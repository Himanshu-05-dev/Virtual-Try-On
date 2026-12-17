-- Phase 2: products table and RLS policies

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_url text not null,
  title text,
  category text not null check (
    category in ('top', 'bottom', 'dress', 'outer', 'feet', 'eyes', 'ears')
  ),
  image_path text not null check (image_path like user_id::text || '/%'),
  image_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists products_user_created_idx
  on public.products (user_id, created_at desc);

alter table public.products enable row level security;

create policy "products_select_own"
  on public.products
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "products_insert_own"
  on public.products
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "products_update_own"
  on public.products
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "products_delete_own"
  on public.products
  for delete
  to authenticated
  using (user_id = (select auth.uid()));
