-- Shipping labels through EasyPost (USPS / UPS / FedEx) and automatic Delivered from tracking

alter table public.site_settings add column if not exists ship_from jsonb;
alter table public.site_settings add column if not exists box_presets jsonb;

create table if not exists public.shipments (
  id                  uuid primary key default gen_random_uuid(),
  inquiry_id          uuid references public.inquiries(id) on delete set null,
  easypost_shipment_id text,
  tracker_id          text,
  carrier             text,
  service             text,
  rate                numeric(10,2),
  tracking            text,
  label_url           text,
  status              text not null default 'label',   -- label | in_transit | delivered | returned | refunded
  created_at          timestamptz not null default now(),
  delivered_at        timestamptz
);
alter table public.shipments enable row level security;
drop policy if exists "signed-in manage" on public.shipments;
create policy "signed-in manage" on public.shipments for all to authenticated using (true) with check (true);
create index if not exists shipments_inquiry on public.shipments(inquiry_id);
create index if not exists shipments_tracking on public.shipments(tracking);

-- EasyPost webhook secret (made automatically); service role only
create table if not exists public.easypost_config (
  id int primary key default 1 check (id = 1),
  webhook_id text, webhook_secret text, updated_at timestamptz not null default now()
);
alter table public.easypost_config enable row level security;
-- which key made the webhook ('test' or 'live'); a new webhook is made when the key's mode changes
alter table public.easypost_config add column if not exists webhook_mode text;

update public.site_settings set
  -- ship-from address is set in the database directly (kept out of this public file)
  ship_from = coalesce(ship_from, jsonb_build_object(
    'name', '<owner name>', 'company', 'Home Painted Platters', 'street1', '<street>',
    'city', '<city>', 'state', 'NJ', 'zip', '<zip>', 'country', 'US', 'email', 'order@homepaintedplatters.com')),
  box_presets = coalesce(box_presets, '[
    {"match": "^9",  "label": "Small box (9\" plate)",          "length": 12, "width": 12, "height": 4, "weight_lb": 2.5},
    {"match": "^11", "label": "Medium box (11\" plate)",        "length": 14, "width": 14, "height": 4, "weight_lb": 3.5},
    {"match": "15|14|oval|rect|wavy|large", "label": "Large box (15\" x 11\" platter)", "length": 18, "width": 14, "height": 5, "weight_lb": 5}
  ]'::jsonb)
where id = 1;

-- The public website key may read only the website's own settings (never ship_from, alert emails, etc.).
revoke select, insert, update, references on public.site_settings from anon;
grant select (id, banner_text, lead_time, hero_image_url, updated_at) on public.site_settings to anon;

-- Tracking notifications (ship/tracking.ts): team push on each status change, customer emails
-- once when the carrier picks the package up and once when it's delivered.
-- shipments.status can now also be out_for_delivery | available_for_pickup | exception
alter table public.shipments add column if not exists shipped_email_at timestamptz;     -- "on its way" email sent
alter table public.shipments add column if not exists delivered_email_at timestamptz;   -- "delivered" email sent
-- Settings → Email & auto-reply → Shipping emails (on by default; not readable by the anon role)
alter table public.site_settings add column if not exists ship_emails_enabled boolean not null default true;
