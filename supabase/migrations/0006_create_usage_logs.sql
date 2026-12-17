-- Phase 2: usage_logs table and RLS policies
-- Writes happen server-side with the secret key (API / worker) to prevent limit tampering.

create table if not exists public.usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  created_at timestamptz not null default now()
);

create index if not exists usage_logs_user_time_idx
  on public.usage_logs (user_id, created_at desc);

alter table public.usage_logs enable row level security;

create policy "usage_logs_select_own"
  on public.usage_logs
  for select
  to authenticated
  using (user_id = (select auth.uid()));
