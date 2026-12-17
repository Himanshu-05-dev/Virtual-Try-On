-- Phase 2: private storage buckets (products, results) and {user_id}/... RLS policies
-- Uploads to products will go through the server in Phase 4; worker writes results via server secret key.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('products', 'products', false, 10485760, array['image/png', 'image/jpeg', 'image/webp']),
  ('results', 'results', false, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "products_storage_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'products'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "results_storage_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'results'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
