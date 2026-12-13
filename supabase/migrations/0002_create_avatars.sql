-- Phase 1: avatars table and RLS policies

create table if not exists public.avatars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  gender text not null check (gender in ('male', 'female')),
  height_cm numeric not null check (height_cm between 120 and 220),
  weight_kg numeric not null check (weight_kg between 30 and 200),
  chest_cm numeric check (chest_cm is null or chest_cm between 50 and 200),
  waist_cm numeric check (waist_cm is null or waist_cm between 50 and 200),
  hips_cm numeric check (hips_cm is null or hips_cm between 50 and 200),
  body_type text not null check (body_type in ('slim', 'average', 'athletic', 'heavy')),
  skin_tone text not null,
  hair_style text not null,
  hair_color text not null,
  base_asset_key text not null,
  base_image_path text not null,
  created_at timestamptz not null default now()
);

create index if not exists avatars_user_created_idx
  on public.avatars (user_id, created_at desc);

alter table public.avatars enable row level security;

create policy "avatars_select_own"
  on public.avatars
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "avatars_insert_own"
  on public.avatars
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "avatars_update_own"
  on public.avatars
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "avatars_delete_own"
  on public.avatars
  for delete
  to authenticated
  using (user_id = (select auth.uid()));
