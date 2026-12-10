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

-- One row per order: latest invoice total and what's been paid (for the labels on the order list)
create or replace view public.order_money with (security_invoker = true) as
select q.id as inquiry_id,
       (select i.total from public.invoices i where i.inquiry_id = q.id and i.status <> 'void' order by i.created_at desc limit 1) as invoiced,
       (select count(*) from public.invoices i where i.inquiry_id = q.id and i.status = 'sent') as open_invoices,
       coalesce((select sum(p.amount) from public.payments p where p.inquiry_id = q.id), 0) as paid
from public.inquiries q;
grant select on public.order_money to authenticated;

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
