-- Invoices and payments (Stripe card payments + cash recorded in the app)

create table if not exists public.invoices (
  id          uuid primary key default gen_random_uuid(),
  number      bigint generated always as identity (start with 1001),
  inquiry_id  uuid not null references public.inquiries(id) on delete cascade,
  items       jsonb not null default '[]',      -- [{ "label": "...", "amount": 150 }]
  total       numeric(10,2) not null,           -- full order total on this invoice
  amount_due  numeric(10,2) not null,           -- what this invoice asks for (deposit, balance or full)
  kind        text not null default 'full',     -- full | deposit | balance | custom
  status      text not null default 'sent',     -- sent | paid | void
  token       text not null unique default encode(gen_random_bytes(18), 'hex'),  -- secret for the pay link
  note        text,
  created_at  timestamptz not null default now(),
  paid_at     timestamptz
);

create table if not exists public.payments (
  id                uuid primary key default gen_random_uuid(),
  inquiry_id        uuid not null references public.inquiries(id) on delete cascade,
  invoice_id        uuid references public.invoices(id) on delete set null,
  amount            numeric(10,2) not null check (amount > 0),
  method            text not null,               -- stripe | cash
  note              text,
  paid_at           timestamptz not null default now(),
  stripe_session_id text unique,
  created_at        timestamptz not null default now()
);

-- Stripe webhook signing secret (created automatically by the pay function); service role only
create table if not exists public.stripe_config (
  id             int primary key default 1 check (id = 1),
  webhook_id     text,
  webhook_secret text,
  account_name   text,
  updated_at     timestamptz not null default now()
);

alter table public.invoices enable row level security;
alter table public.payments enable row level security;
alter table public.stripe_config enable row level security;
drop policy if exists "signed-in manage" on public.invoices;
drop policy if exists "signed-in manage" on public.payments;
create policy "signed-in manage" on public.invoices for all to authenticated using (true) with check (true);
create policy "signed-in manage" on public.payments for all to authenticated using (true) with check (true);
create index if not exists invoices_inquiry on public.invoices(inquiry_id);
create index if not exists payments_inquiry on public.payments(inquiry_id);

-- Invoices made in Stripe itself, synced into the app (matched to orders by the customer's email)
alter table public.invoices alter column inquiry_id drop not null;          -- null = not matched to an order yet
alter table public.invoices add column if not exists source text not null default 'app';   -- app | stripe
alter table public.invoices add column if not exists stripe_invoice_id text unique;
alter table public.invoices add column if not exists stripe_number text;
alter table public.invoices add column if not exists hosted_url text;
alter table public.invoices add column if not exists customer_email text;
alter table public.invoices add column if not exists customer_name text;
alter table public.payments add column if not exists stripe_invoice_id text unique;
alter table public.payments alter column inquiry_id drop not null;  -- payment on a Stripe invoice not matched to an order yet

-- (the order_money view is at the end of this file, with the invoices that cover several orders)

-- Sales tax and PDF copies
alter table public.site_settings add column if not exists tax_rate numeric(6,3) not null default 6.625;   -- percent
alter table public.site_settings add column if not exists tax_label text not null default 'NJ sales tax';
alter table public.invoices add column if not exists subtotal numeric(10,2);
alter table public.invoices add column if not exists tax_rate numeric(6,3);
alter table public.invoices add column if not exists tax_amount numeric(10,2);
alter table public.invoices add column if not exists pdf_path text;      -- in the private "invoices" storage bucket
insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false) on conflict (id) do nothing;
drop policy if exists "signed-in read invoices" on storage.objects;
create policy "signed-in read invoices" on storage.objects for select to authenticated using (bucket_id = 'invoices');

-- Automatic order status (only ever moves forward; archived orders are left alone)
--   invoice sent → Invoiced ('quoted') · any payment (deposit, cash, card) → Painting
--   tracking number added → Shipped
create or replace function public.advance_status(p_id uuid, p_to text) returns void language sql security definer set search_path = public as $$
  update public.inquiries set status = p_to
  where id = p_id and status <> 'archived'
    and array_position(array['new','quoted','painting','shipped','delivered'], status)
      < array_position(array['new','quoted','painting','shipped','delivered'], p_to);
$$;
create or replace function public.on_invoice_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.inquiry_id is not null and new.status <> 'void' then perform public.advance_status(new.inquiry_id, 'quoted'); end if;
  return new;
end $$;
create or replace function public.on_payment_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.inquiry_id is not null then perform public.advance_status(new.inquiry_id, 'painting'); end if;
  if new.invoice_id is not null then
    perform public.advance_status(io.inquiry_id, 'painting') from public.invoice_orders io where io.invoice_id = new.invoice_id;
  end if;
  return new;
end $$;
create or replace function public.on_tracking_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.tracking, '') <> '' and coalesce(old.tracking, '') = '' and new.status in ('new','quoted','painting') then new.status := 'shipped'; end if;
  return new;
end $$;
drop trigger if exists invoice_status on public.invoices;
create trigger invoice_status after insert or update of inquiry_id on public.invoices for each row execute function public.on_invoice_status();
drop trigger if exists payment_status on public.payments;
create trigger payment_status after insert or update of inquiry_id on public.payments for each row execute function public.on_payment_status();
drop trigger if exists tracking_status on public.inquiries;
create trigger tracking_status before update of tracking on public.inquiries for each row execute function public.on_tracking_status();

-- Only the database (triggers) and server functions may run the status helpers; never the public API.
revoke execute on function public.advance_status(uuid, text), public.on_invoice_status(),
  public.on_payment_status(), public.on_tracking_status() from public, anon, authenticated;
grant execute on function public.advance_status(uuid, text) to service_role;
create index if not exists payments_invoice_id_idx on public.payments (invoice_id);


-- One invoice covering several orders.
-- invoice_orders has a row per order only when an invoice covers more than one. "weight" is that order's part
-- of the invoice in dollars; only the proportions matter, so the split follows if Stripe changes the total.
-- invoices.inquiry_id stays the main order (the one the PDF and the pay link belong to) and is always one of the rows.
create table if not exists public.invoice_orders (
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  inquiry_id uuid not null references public.inquiries(id) on delete cascade,
  weight     numeric(10,2) not null check (weight > 0),
  primary key (invoice_id, inquiry_id)
);
create index if not exists invoice_orders_inquiry on public.invoice_orders(inquiry_id);
alter table public.invoice_orders enable row level security;
drop policy if exists "signed-in manage" on public.invoice_orders;
create policy "signed-in manage" on public.invoice_orders for all to authenticated using (true) with check (true);

-- every invoice's order(s) with the part (0 to 1) each one carries
create or replace view public.invoice_shares with (security_invoker = true) as
select io.invoice_id, io.inquiry_id, io.weight / sum(io.weight) over (partition by io.invoice_id) as share
from public.invoice_orders io
union all
select i.id, i.inquiry_id, 1::numeric from public.invoices i
where i.inquiry_id is not null and not exists (select 1 from public.invoice_orders x where x.invoice_id = i.id);
revoke all on public.invoice_orders, public.invoice_shares from anon;
grant select, insert, update, delete on public.invoice_orders to authenticated, service_role;
grant select on public.invoice_shares to authenticated, service_role;

-- per order: its part of what's been invoiced, and its part of what's been paid.
-- Every Stripe invoice is its own charge. A final invoice made in the app repeats the deposit invoice's lines, so only
-- the latest app one counts, and it replaces Stripe invoices from before it that are still open (chargedInvoices in the app).
create or replace view public.order_money with (security_invoker = true) as
select q.id as inquiry_id,
       (select round(sum(i.total * s.share), 2)::numeric(10,2) from public.invoice_shares s join public.invoices i on i.id = s.invoice_id
         where s.inquiry_id = q.id and i.status <> 'void'
           and not exists (select 1 from public.invoice_shares s2 join public.invoices later on later.id = s2.invoice_id
             where s2.inquiry_id = q.id and later.source <> 'stripe' and later.status <> 'void' and later.created_at > i.created_at
               and not (i.source = 'stripe' and i.status = 'paid'))) as invoiced,
       (select count(*) from public.invoice_shares s join public.invoices i on i.id = s.invoice_id
         where s.inquiry_id = q.id and i.status = 'sent') as open_invoices,
       round(coalesce((select sum(p.amount) from public.payments p where p.inquiry_id = q.id
           and not exists (select 1 from public.invoice_orders x where x.invoice_id = p.invoice_id)), 0)
         + coalesce((select sum(p.amount * s.share) from public.invoice_orders io
             join public.invoice_shares s on s.invoice_id = io.invoice_id and s.inquiry_id = io.inquiry_id
             join public.payments p on p.invoice_id = io.invoice_id where io.inquiry_id = q.id), 0), 2) as paid
from public.inquiries q;
grant select on public.order_money to authenticated;

-- Set which orders an invoice covers: p_orders = [{ "id": "<order>", "weight": 159.90 }, ...] (one or more)
create or replace function public.set_invoice_orders(p_invoice uuid, p_orders jsonb) returns void
language plpgsql set search_path = public as $$
declare n int; main uuid; cur uuid;
begin
  select inquiry_id into cur from public.invoices where id = p_invoice for update;
  if not found then raise exception 'Invoice not found'; end if;
  select count(distinct x->>'id') into n from jsonb_array_elements(p_orders) x;
  if n < 1 or n <> jsonb_array_length(p_orders) then raise exception 'Choose at least one order, each only once'; end if;
  if exists (select 1 from jsonb_array_elements(p_orders) x where (x->>'id')::uuid = cur) then main := cur;
  else main := (p_orders->0->>'id')::uuid; end if;
  delete from public.invoice_orders where invoice_id = p_invoice;
  if main is distinct from cur then
    update public.invoices set inquiry_id = main where id = p_invoice;
    update public.payments set inquiry_id = main where invoice_id = p_invoice;
  end if;
  if n > 1 then
    insert into public.invoice_orders (invoice_id, inquiry_id, weight)
    select p_invoice, (x->>'id')::uuid, (x->>'weight')::numeric from jsonb_array_elements(p_orders) x;
  end if;
end $$;
revoke execute on function public.set_invoice_orders(uuid, jsonb) from public, anon;
grant execute on function public.set_invoice_orders(uuid, jsonb) to authenticated, service_role;

-- Automatic status for every order on a shared invoice, not only the main one
create or replace function public.on_invoice_order_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.payments where invoice_id = new.invoice_id) then perform public.advance_status(new.inquiry_id, 'painting');
  elsif exists (select 1 from public.invoices where id = new.invoice_id and status <> 'void') then perform public.advance_status(new.inquiry_id, 'quoted'); end if;
  return new;
end $$;
drop trigger if exists invoice_order_status on public.invoice_orders;
create trigger invoice_order_status after insert on public.invoice_orders for each row execute function public.on_invoice_order_status();

-- Deleting the main order of a shared invoice hands the invoice and its payments to another order it covers,
-- instead of deleting them with the order
create or replace function public.keep_shared_invoices() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select i.id, (select x.inquiry_id from public.invoice_orders x where x.invoice_id = i.id and x.inquiry_id <> old.id limit 1) as other
           from public.invoices i where i.inquiry_id = old.id loop
    if r.other is not null then
      update public.invoices set inquiry_id = r.other where id = r.id;
      update public.payments set inquiry_id = r.other where invoice_id = r.id;
    end if;
  end loop;
  return old;
end $$;
drop trigger if exists keep_shared_invoices on public.inquiries;
create trigger keep_shared_invoices before delete on public.inquiries for each row execute function public.keep_shared_invoices();
revoke execute on function public.on_invoice_order_status(), public.keep_shared_invoices() from public, anon, authenticated;
