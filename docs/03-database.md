# 03 — Database

> Read `PROJECT.md` first. Phases 0–2. Depends on `02-auth.md`.

## Goal
Define the Postgres schema (Supabase), migrations, and RLS policies.
Every user-owned table has `user_id` so `tenant_id` can be added later.

## Rules
- All schema changes go through **migration files** in the repo
  (`server/migrations/` or Supabase CLI migrations). Never edit tables by hand
  in the dashboard without a matching migration.
- Use `uuid` primary keys (`gen_random_uuid()`), `timestamptz` for times.
- Every user-owned table: `user_id uuid not null references auth.users(id) on delete cascade`.
- Deleting a user must cascade and remove their data.
- RLS enabled on every table that holds user data.

## Schema (initial)

```sql
-- profiles: one row per user
create table profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  consent_accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- avatars
create table avatars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  gender text not null check (gender in ('male','female')),
  height_cm numeric not null,
  weight_kg numeric not null,
  chest_cm numeric,
  waist_cm numeric,
  hips_cm numeric,
  body_type text not null,           -- slim | average | athletic | heavy
  skin_tone text not null,
  hair_style text not null,
  hair_color text not null,
  base_asset_key text not null,      -- which pre-made avatar asset is used
  base_image_path text not null,     -- storage path of the base image
  created_at timestamptz not null default now()
);

-- products parsed from links
create table products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_url text not null,
  title text,
  category text not null check (category in
    ('top','bottom','dress','outer','feet','eyes','ears')),
  image_path text not null,          -- storage path of cleaned product image
  image_hash text not null,          -- used in cache keys
  created_at timestamptz not null default now()
);

-- outfits: current slots for an avatar
create table outfits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  avatar_id uuid not null references avatars(id) on delete cascade,
  slots jsonb not null default '{}'::jsonb,   -- { top: productId, bottom: productId, ... }
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- each step result in the try-on chain (also acts as cache index)
create table tryon_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  outfit_id uuid references outfits(id) on delete set null,
  step text not null,                -- bottom | top | outer | feet | eyes | ears
  cache_key text not null,
  image_path text,
  provider text not null,
  duration_ms integer,
  cost_usd numeric,
  status text not null check (status in ('queued','running','done','failed')),
  error text,
  created_at timestamptz not null default now()
);
create unique index tryon_results_cache_idx
  on tryon_results (user_id, cache_key) where status = 'done';

-- usage tracking (limits and analytics)
create table usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,              -- tryon_step | link_parse | avatar_create ...
  created_at timestamptz not null default now()
);
create index usage_logs_user_time_idx on usage_logs (user_id, created_at desc);
```

## RLS (apply to every table above)

```sql
alter table avatars enable row level security;

create policy "own rows select" on avatars
  for select using (user_id = auth.uid());
create policy "own rows insert" on avatars
  for insert with check (user_id = auth.uid());
create policy "own rows update" on avatars
  for update using (user_id = auth.uid());
create policy "own rows delete" on avatars
  for delete using (user_id = auth.uid());
```
`profiles` uses the same pattern. Repeat for `products`, `outfits`,
`tryon_results`, `usage_logs`. Write a test that confirms user A cannot read
or modify user B's rows.

## Storage buckets
- `avatars-base` — pre-made avatar assets (can be public or app-readable)
- `products` — cleaned product images (**private**)
- `results` — generated try-on images (**private**)
- Path convention: `{user_id}/{uuid}.png` so storage policies can match the
  first folder to `auth.uid()`.
- Access via signed URLs with short expiry.

## Notes
- Cache lookups are scoped by `user_id` for privacy. Sharing cache between
  users (for same avatar asset + same product) is a later optimization and must
  not leak any user-specific image.
- Keep `slots` as JSON for flexibility. If it grows complex, normalize later.
- Add `tenant_id` columns only in the SaaS stage (see `11-saas-roadmap.md`).

## Definition of done
- [ ] Migrations create all tables, indexes, and buckets
- [ ] RLS enabled and policies tested for cross-user access
- [ ] Deleting a user removes all their rows and storage objects
- [ ] Typed DB access layer (generated types or zod) used by modules
