-- Patil Lawns: Shared Cloud Sync Schema for Supabase
-- Run this once in your Supabase project's SQL Editor.

create table if not exists public.patil_bookings (
  id text primary key,
  lawn_id text not null default 'patil-lawns-main',
  date text not null,
  slot text not null,
  event_type text not null,
  venue_area text not null,
  customer_name text not null,
  customer_phone text not null,
  guest_count integer,
  reminder_days integer not null default 2,
  total_amount numeric not null default 0,
  paid_amount numeric not null default 0,
  notes text not null default '',
  locked boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists patil_bookings_lawn_date_idx
  on public.patil_bookings (lawn_id, date);

alter table public.patil_bookings enable row level security;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.patil_bookings to anon, authenticated;

drop policy if exists "Patil Lawns shared register access" on public.patil_bookings;
create policy "Patil Lawns shared register access"
  on public.patil_bookings
  for all
  to anon, authenticated
  using (true)
  with check (true);

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'patil_bookings'
  ) then
    alter publication supabase_realtime add table public.patil_bookings;
  end if;
end $$;
