-- Editable website content (managed from the Orders app -> Website tab).
-- Public visitors can read visible content; only signed-in users can change it.

create table if not exists public.site_products (
  id            uuid primary key default gen_random_uuid(),
  sort          int not null default 0,
  name          text not null,                 -- e.g. Large Platter
  price         numeric(10,2),
  price_suffix  text not null default '',      -- e.g. "+" to show $150+
  tagline       text,                          -- small gold line, e.g. Oval · Rectangle · Wavy
  description   text,
  options       text[] not null default '{}',  -- shapes/sizes offered in the order form
  shipping_size text not null default '15' check (shipping_size in ('8','11','15')),
  sold_out      boolean not null default false,
  visible       boolean not null default true,
  updated_at    timestamptz not null default now()
);

create table if not exists public.site_addons (
  id         uuid primary key default gen_random_uuid(),
  sort       int not null default 0,
  name       text not null,
  price      numeric(10,2),
  sold_out   boolean not null default false,
  visible    boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.site_gallery (
  id         uuid primary key default gen_random_uuid(),
  sort       int not null default 0,
  image_url  text not null,
  title      text,          -- big text on hover, e.g. 15" x 11" Oval
  caption    text,          -- small text, e.g. Coastal Ranch Home
  alt        text,          -- description for screen readers / Google
  visible    boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.site_settings (
  id             int primary key default 1 check (id = 1),
  banner_text    text,                 -- optional announcement bar at the top of the site
  lead_time      text not null default '2-3 weeks',
  hero_image_url text,
  stage_defaults jsonb,          -- saved slider values for "Place on linen" in the app
  updated_at     timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['site_products','site_addons','site_gallery','site_settings'] loop
    execute format('drop trigger if exists %1$s_touch on public.%1$s', t);
    execute format('create trigger %1$s_touch before update on public.%1$s for each row execute function public.touch_updated_at()', t);
    execute format('alter table public.%s enable row level security', t);
    execute format('drop policy if exists "public read" on public.%s', t);
    execute format('drop policy if exists "signed-in manage" on public.%s', t);
    execute format('create policy "signed-in manage" on public.%s for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

create policy "public read" on public.site_products for select to anon using (visible);
create policy "public read" on public.site_addons   for select to anon using (visible);
create policy "public read" on public.site_gallery  for select to anon using (visible);
create policy "public read" on public.site_settings for select to anon using (true);

-- Public image bucket for website photos (anyone can view; signed-in users upload)
insert into storage.buckets (id, name, public, file_size_limit)
values ('site-images', 'site-images', true, 10485760)
on conflict (id) do nothing;

drop policy if exists "signed-in upload site images" on storage.objects;
create policy "signed-in upload site images" on storage.objects
  for insert to authenticated with check (bucket_id = 'site-images');
drop policy if exists "signed-in change site images" on storage.objects;
create policy "signed-in change site images" on storage.objects
  for update to authenticated using (bucket_id = 'site-images');
drop policy if exists "signed-in delete site images" on storage.objects;
create policy "signed-in delete site images" on storage.objects
  for delete to authenticated using (bucket_id = 'site-images');
drop policy if exists "signed-in list site images" on storage.objects;
create policy "signed-in list site images" on storage.objects
  for select to authenticated using (bucket_id = 'site-images');

-- Seed with the content the site had when this was set up (only if empty)
insert into public.site_products (sort, name, price, tagline, description, options, shipping_size)
select * from (values
  (1, '9" Plate',      105.00, null, 'Charming compact size for smaller spaces',            array['9" Round'],  '8'),
  (2, '11" Plate',     130.00, null, 'Perfect for smaller homes or as part of a collection', array['11" Round'], '11'),
  (3, 'Large Platter', 150.00, 'Oval · Rectangle · Wavy', 'Showcases intricate architectural details beautifully',
     array['15" x 11" Oval','15" x 11" Rectangle','14" x 11" Wavy'], '15')
) v where not exists (select 1 from public.site_products);

insert into public.site_addons (sort, name, price)
select * from (values (1, 'Small Plate Stand', 15.00), (2, 'Large Platter Stand', 20.00)) v
where not exists (select 1 from public.site_addons);

insert into public.site_gallery (sort, image_url, title, caption, alt)
select * from (values
  (1, '/images/bartletts-full.jpg', '15" x 11" Rectangular', '21 Cobblestone Road',      'The Bartletts - Colonial home on rectangular platter with address'),
  (2, '/images/fries-full.jpg',     '15" x 11" Oval',        'Coastal Ranch Home',       'The Fries'' 2009 - Coastal home with palm trees on oval platter'),
  (3, '/images/god-bless-full.jpg', '9" Round',              'Split-Level Home',         'God Bless Our Home - Split-level home on circular platter'),
  (4, '/images/brodys-full.jpg',    '11" Round',             'Colonial Style Home',      'The Brodys - Colonial home with dormers on circular platter'),
  (5, '/images/smiths-full.jpg',    '14" x 11" Wavy',        'Ranch Style Home',         'The Smiths 2025 - Ranch home on wavy rectangular platter'),
  (6, '/images/diamante-full.jpg',  '15" x 11" Oval',        'Contemporary Split-Level', 'The Diamante Family - Modern home on oval platter')
) v where not exists (select 1 from public.site_gallery);

insert into public.site_settings (id, lead_time, hero_image_url)
values (1, '2-3 weeks', '/images/group-plates.jpg')
on conflict (id) do nothing;

-- Per-product: show a pricing card (if false, still offered in the order form)
alter table public.site_products add column if not exists show_card boolean not null default true;
