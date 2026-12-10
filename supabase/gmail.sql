-- Gmail connection for order@ (Orders app emails). Only server functions can
-- read these tables: row-level security is on and there are no policies.

create table if not exists public.gmail_auth (
  id            int primary key default 1 check (id = 1),
  email         text not null,
  refresh_token text not null,
  history_id    text,                 -- where the mailbox check left off
  connected_at  timestamptz not null default now(),
  last_sync_at  timestamptz,
  last_error    text
);
alter table public.gmail_auth enable row level security;

create table if not exists public.gmail_oauth_states (
  state      text primary key,
  created_at timestamptz not null default now()
);
alter table public.gmail_oauth_states enable row level security;

-- New-email marker on orders
alter table public.inquiries add column if not exists email_unread boolean not null default false;
alter table public.inquiries add column if not exists last_email_at timestamptz;

-- Auto-reply ("inquiry received") settings, editable in the app
alter table public.site_settings add column if not exists auto_reply_enabled boolean not null default false;
alter table public.site_settings add column if not exists email_from_name text not null default 'Home Painted Platters';
alter table public.site_settings add column if not exists auto_reply_subject text not null default 'We received your inquiry – Home Painted Platters';
-- review request email (sent from an order once it is delivered)
alter table public.site_settings add column if not exists review_link text;
alter table public.site_settings add column if not exists review_subject text;
alter table public.site_settings add column if not exists review_body text;
alter table public.inquiries add column if not exists review_requested_at timestamptz;
alter table public.site_settings add column if not exists auto_reply_body text not null default
'Hi {first_name},

Thank you so much for reaching out about a hand-painted platter! I''ve received your inquiry and will be in touch soon to talk through the details.

If you have more photos of the home, you can simply reply to this email and attach them.

Warmly,
Eleni
Home Painted Platters
homepaintedplatters.com';
alter table public.site_settings add column if not exists auto_reply_last_sent_at timestamptz;

revoke all on public.gmail_auth, public.gmail_oauth_states from anon, authenticated;

-- New inquiry: push notification (existing) + auto-reply request to the gmail function.
-- Replace PUSH_SECRET_HERE with the real secret when running by hand.
create or replace function public.notify_new_inquiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'new' and not new.is_read and coalesce(new.raw->>'imported', '') <> 'true' then
    perform net.http_post(
      url     := 'https://hjqsqwgjycryprpvxedo.supabase.co/functions/v1/send-push',
      body    := jsonb_build_object('id', new.id, 'name', new.name, 'platter', new.platter, 'message', left(new.message, 200)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', 'PUSH_SECRET_HERE')
    );
    if new.source = 'website' and new.email is not null then
      perform net.http_post(
        url     := 'https://hjqsqwgjycryprpvxedo.supabase.co/functions/v1/gmail/sync',
        body    := jsonb_build_object('action', 'autoreply', 'id', new.id),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', 'PUSH_SECRET_HERE')
      );
    end if;
  end if;
  return new;
end $$;

-- Check the mailbox for new customer emails every 3 minutes
create extension if not exists pg_cron;
select cron.unschedule('gmail-sync') where exists (select 1 from cron.job where jobname = 'gmail-sync');
select cron.schedule('gmail-sync', '*/3 * * * *', $cron$
  select net.http_post(
    url     := 'https://hjqsqwgjycryprpvxedo.supabase.co/functions/v1/gmail/sync',
    body    := '{"action":"sync"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', 'PUSH_SECRET_HERE')
  );
$cron$);

-- "New order inquiry" alert emails sent by the app (replaces Basin's notification emails)
alter table public.site_settings add column if not exists alert_enabled boolean not null default true;
alter table public.site_settings add column if not exists alert_emails text not null default 'order@homepaintedplatters.com';

-- Weekly backup email to order@ (Mondays 13:19 UTC, morning US Eastern)
select cron.unschedule('weekly-backup') where exists (select 1 from cron.job where jobname = 'weekly-backup');
select cron.schedule('weekly-backup', '19 13 * * 1', $cron$
  select net.http_post(
    url     := 'https://hjqsqwgjycryprpvxedo.supabase.co/functions/v1/gmail/sync',
    body    := '{"action":"backup"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', 'PUSH_SECRET_HERE'),
    timeout_milliseconds := 30000
  );
$cron$);

-- Google Sheet copy of every inquiry (created in the order@ Google Drive by the app)
alter table public.gmail_auth add column if not exists sheet_id text;

-- Order files backed up to Google Drive (order@'s Drive, "Home Painted Platters – Order backups").
-- One folder per order: order-details.json, photos, sketches, invoice PDFs and shipping labels. Not emails.
alter table public.gmail_auth add column if not exists drive_backup_folder_id text;
alter table public.gmail_auth add column if not exists drive_backup_at timestamptz;
alter table public.gmail_auth add column if not exists drive_backup_summary jsonb;
alter table public.gmail_auth add column if not exists drive_backup_error text;
alter table public.gmail_auth add column if not exists drive_backup_running_at timestamptz;

create table if not exists public.order_backups (
  inquiry_id      uuid primary key references public.inquiries(id) on delete cascade,
  folder_id       text not null,          -- the order's Drive folder
  details_file_id text,                   -- its order-details.json
  details_hash    text,                   -- rewritten only when this changes
  updated_at      timestamptz not null default now()
);
create table if not exists public.order_backup_files (
  source        text primary key,         -- 'inquiry-photos:<path>', 'invoices:<path>', 'label:<shipment id>', 'url:<url>'
  inquiry_id    uuid,
  drive_file_id text not null,            -- 'missing' if the file was already gone from storage
  backed_up_at  timestamptz not null default now()
);
alter table public.order_backups enable row level security;        -- no policies: server functions only
alter table public.order_backup_files enable row level security;
revoke all on public.order_backups, public.order_backup_files from anon, authenticated;

-- Copy new order files to Drive nightly at 1 AM New York time. pg_cron is UTC, so it fires at 05:00 and
-- 06:00 UTC and the function only runs the one that is 1 AM in New York (EST or EDT).
-- Consecutive failed nights are counted; the team is emailed on the 3rd.
alter table public.gmail_auth add column if not exists drive_backup_fail_count int not null default 0;
select cron.unschedule('drive-backup') where exists (select 1 from cron.job where jobname = 'drive-backup');
select cron.schedule('drive-backup', '0 5,6 * * *', $cron$
  select net.http_post(
    url     := 'https://hjqsqwgjycryprpvxedo.supabase.co/functions/v1/gmail/sync',
    body    := '{"action":"drive_backup","nightly":true}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', 'PUSH_SECRET_HERE')
  );
$cron$);
