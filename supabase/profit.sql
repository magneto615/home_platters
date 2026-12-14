-- Profit breakdown (Settings → Profit): what blanks, stands, supplies and overhead cost.
-- One row, signed-in users only. The public website key can't read it.
-- costs = { products: {"<product name>": cost}, addons: {"<stand name>": cost},
--           supplies: [{label, amount}]  (per order),
--           overhead: [{label, amount, every: "month"|"year"|"once", date}],
--           card_pct, card_fixed }        (card fee on each Stripe payment)
create table if not exists public.business_costs (
  id         int primary key default 1 check (id = 1),
  costs      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.business_costs enable row level security;
drop policy if exists "signed-in manage" on public.business_costs;
create policy "signed-in manage" on public.business_costs for all to authenticated using (true) with check (true);
revoke all on public.business_costs from anon;
insert into public.business_costs (id) values (1) on conflict (id) do nothing;
