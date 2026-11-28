-- Website visitor stats, collected by js/stats.js on homepaintedplatters.com.
-- No cookies, no IP addresses, no personal data: a random per-visit id (kept only
-- for that browser tab), the page section, where the visitor came from, and device type.
-- The public can only ADD rows (with strict limits); only signed-in app users can read them.

create table if not exists public.site_events (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visit_id   text not null check (length(visit_id) between 8 and 40),
  type       text not null check (type in ('view','section','form_start','inquiry')),
  detail     text check (length(detail) <= 40),          -- section name for 'section'
  source     text check (length(source) <= 40),          -- instagram, google, direct, ad name...
  medium     text check (length(medium) <= 40),          -- ad, bio, social, search, referral...
  campaign   text check (length(campaign) <= 60),
  referrer   text check (length(referrer) <= 120),       -- referring site (host only)
  device     text check (device in ('mobile','desktop'))
);
create index if not exists site_events_created_idx on public.site_events (created_at);

alter table public.site_events enable row level security;
drop policy if exists "public can add events" on public.site_events;
create policy "public can add events" on public.site_events for insert to anon, authenticated with check (true);
drop policy if exists "signed-in read events" on public.site_events;
create policy "signed-in read events" on public.site_events for select to authenticated using (true);
grant insert on public.site_events to anon;

-- Where each website inquiry came from (e.g. "instagram · ad · spring-test")
alter table public.inquiries add column if not exists came_from text;
