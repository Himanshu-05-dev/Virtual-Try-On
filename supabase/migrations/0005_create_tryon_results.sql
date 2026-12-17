-- Phase 2: tryon_results table (step cache & run log) and RLS policies
-- Writes happen server-side with the secret key (worker).
-- Workers must insert with ON CONFLICT DO NOTHING for the partial unique cache index (used in Phase 3).

create table if not exists public.tryon_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  outfit_id uuid references public.outfits(id) on delete set null,
  step text not null check (
    step in ('bottom', 'top', 'dress', 'outer', 'feet', 'eyes', 'ears')
  ),
  cache_key text not null,
  image_path text check (image_path is null or image_path like user_id::text || '/%'),
  provider text not null,
  duration_ms integer,
  cost_usd numeric,
  status text not null check (status in ('queued', 'running', 'done', 'failed')),
  error text,
  created_at timestamptz not null default now()
);

create unique index if not exists tryon_results_cache_idx
  on public.tryon_results (user_id, cache_key)
  where status = 'done';

create index if not exists tryon_results_outfit_created_idx
  on public.tryon_results (outfit_id, created_at desc);

alter table public.tryon_results enable row level security;

create policy "tryon_results_select_own"
  on public.tryon_results
  for select
  to authenticated
  using (user_id = (select auth.uid()));
