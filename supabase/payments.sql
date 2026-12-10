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
