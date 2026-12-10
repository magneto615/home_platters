-- Push notifications: device subscriptions + trigger that calls send-push
-- on every new (unread) inquiry. Replace PUSH_SECRET_HERE with the
-- send-push function's PUSH_SECRET when running this by hand.

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text
);

alter table public.push_subscriptions enable row level security;
drop policy if exists "own subscriptions" on public.push_subscriptions;
create policy "own subscriptions" on public.push_subscriptions
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create index if not exists push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

create extension if not exists pg_net;

create or replace function public.notify_new_inquiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- imported historical inquiries (raw.imported = true) never notify
  if new.status = 'new' and not new.is_read and coalesce(new.raw->>'imported', '') <> 'true' then
    perform net.http_post(
      url     := 'https://hjqsqwgjycryprpvxedo.supabase.co/functions/v1/send-push',
      body    := jsonb_build_object('id', new.id, 'name', new.name, 'platter', new.platter, 'message', left(new.message, 200)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', 'PUSH_SECRET_HERE')
    );
  end if;
  return new;
end $$;

revoke all on function public.notify_new_inquiry() from public, anon, authenticated;

drop trigger if exists inquiries_notify on public.inquiries;
create trigger inquiries_notify after insert on public.inquiries
  for each row execute function public.notify_new_inquiry();
