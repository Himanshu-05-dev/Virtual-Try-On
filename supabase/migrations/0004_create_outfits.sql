-- Phase 2: outfits table, updated_at trigger, and RLS policies

create table if not exists public.outfits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  avatar_id uuid not null references public.avatars(id) on delete cascade,
  slots jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists outfits_user_updated_idx
  on public.outfits (user_id, updated_at desc);

create index if not exists outfits_avatar_idx
  on public.outfits (avatar_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_outfits_updated_at on public.outfits;

create trigger set_outfits_updated_at
  before update on public.outfits
  for each row
  execute procedure public.set_updated_at();

alter table public.outfits enable row level security;

create policy "outfits_select_own"
  on public.outfits
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "outfits_insert_own"
  on public.outfits
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "outfits_update_own"
  on public.outfits
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "outfits_delete_own"
  on public.outfits
  for delete
  to authenticated
  using (user_id = (select auth.uid()));
