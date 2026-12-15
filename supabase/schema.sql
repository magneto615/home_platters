-- Home Painted Platters order tracker
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.

create table if not exists public.inquiries (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  basin_id    text unique,              -- Basin submission id (prevents duplicates)
  source      text not null default 'website',  -- website | instagram | email | other
  name        text,
  email       text,
  phone       text,
  address     text,                     -- house address (from the website form)
  ship_address text,                    -- where the platter ships, if different
  platter     text,
  stand       text,
  message     text,
  photos      jsonb not null default '[]'::jsonb,  -- array of photo URLs
  status      text not null default 'new'
              check (status in ('new','quoted','painting','shipped','delivered','archived')),
  is_read     boolean not null default false,
  price       numeric(10,2),
  tracking    text,
  notes       text,
  raw         jsonb                     -- original webhook payload, for reference
);

create index if not exists inquiries_status_created_idx
  on public.inquiries (status, created_at desc);

-- keep updated_at current
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists inquiries_touch on public.inquiries;
create trigger inquiries_touch before update on public.inquiries
  for each row execute function public.touch_updated_at();

-- Only signed-in users may read/write. Sign-ups are disabled in
-- Auth settings, so the only signed-in user is the account you create.
alter table public.inquiries enable row level security;

drop policy if exists "signed-in users manage inquiries" on public.inquiries;
create policy "signed-in users manage inquiries" on public.inquiries
  for all to authenticated using (true) with check (true);

-- live updates in the app
do $$ begin
  alter publication supabase_realtime add table public.inquiries;
exception when duplicate_object then null; end $$;

-- Private photo storage for inquiries submitted directly from the website
insert into storage.buckets (id, name, public, file_size_limit)
values ('inquiry-photos', 'inquiry-photos', false, 10485760)
on conflict (id) do nothing;

drop policy if exists "signed-in users read inquiry photos" on storage.objects;
create policy "signed-in users read inquiry photos" on storage.objects
  for select to authenticated using (bucket_id = 'inquiry-photos');

-- Deleting an archived order also removes its uploaded photos
drop policy if exists "signed-in users delete inquiry photos" on storage.objects;
create policy "signed-in users delete inquiry photos" on storage.objects
  for delete to authenticated using (bucket_id = 'inquiry-photos');

-- The Orders app lets the owner add her own photos to an order (stored under manual/<inquiry_id>/)
drop policy if exists "signed-in users upload inquiry photos" on storage.objects;
create policy "signed-in users upload inquiry photos" on storage.objects
  for insert to authenticated with check (bucket_id = 'inquiry-photos');

-- separate shipping address (added later)
alter table public.inquiries add column if not exists ship_address text;

-- Contact-form spam guard: salted hash of the sender's IP (never the IP itself), to limit repeat senders
alter table public.inquiries add column if not exists client_hash text;
create index if not exists inquiries_client_hash_idx on public.inquiries (client_hash, created_at desc);

-- How the order gets to the customer: 'ship' (label / tracking) or 'hand' (hand-delivered). Empty means ship.
alter table public.inquiries add column if not exists delivery text check (delivery in ('ship','hand'));

-- Orders with more than one plate: [{ "platter": "9\" Plate", "stand": "Small Plate Stand", "address": "house painted on it", "message": "wording to paint" }, ...].
-- Empty means one plate, taken from platter / stand / address, which always mirror plate 1.
alter table public.inquiries add column if not exists pieces jsonb check (pieces is null or jsonb_typeof(pieces) = 'array');
