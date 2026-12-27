-- MerkleGuard Supabase Schema
-- Paste the entire contents into the Supabase SQL Editor and click Run.
-- The script is fully idempotent — safe to run again at any time.

-- ============================================================
-- EXTENSIONS
-- ============================================================
create extension if not exists "pgcrypto";

-- ============================================================
-- TABLE: datasets
-- ============================================================
create table if not exists public.datasets (
    id              uuid primary key default gen_random_uuid(),
    user_id         uuid not null default auth.uid()
                        references auth.users (id) on delete cascade,
    name            text not null,
    source_type     text not null default 'text',
    block_size      integer not null default 1024,
    original_size   bigint not null default 0,
    merkle_root     text,
    block_count     integer not null default 0,
    is_reference    boolean not null default false,
    storage_path    text,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

-- ============================================================
-- TABLE: integrity_reports
-- ============================================================
create table if not exists public.integrity_reports (
    id                      uuid primary key default gen_random_uuid(),
    user_id                 uuid not null default auth.uid()
                                references auth.users (id) on delete cascade,
    reference_dataset_id    uuid references public.datasets (id) on delete set null,
    suspect_name            text,
    intact                  boolean not null default false,
    modified_blocks         jsonb,
    brute_force_comparisons integer,
    merkle_comparisons      integer,
    created_at              timestamptz not null default now()
);

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================

alter table public.datasets          enable row level security;
alter table public.integrity_reports enable row level security;

drop policy if exists "datasets_select"  on public.datasets;
drop policy if exists "datasets_insert"  on public.datasets;
drop policy if exists "datasets_update"  on public.datasets;
drop policy if exists "datasets_delete"  on public.datasets;

drop policy if exists "reports_select"   on public.integrity_reports;
drop policy if exists "reports_insert"   on public.integrity_reports;
drop policy if exists "reports_update"   on public.integrity_reports;
drop policy if exists "reports_delete"   on public.integrity_reports;

create policy "datasets_select"  on public.datasets for select  using (user_id = auth.uid());
create policy "datasets_insert"  on public.datasets for insert  with check (user_id = auth.uid());
create policy "datasets_update"  on public.datasets for update  using (user_id = auth.uid());
create policy "datasets_delete"  on public.datasets for delete  using (user_id = auth.uid());

create policy "reports_select"   on public.integrity_reports for select  using (user_id = auth.uid());
create policy "reports_insert"   on public.integrity_reports for insert  with check (user_id = auth.uid());
create policy "reports_update"   on public.integrity_reports for update  using (user_id = auth.uid());
create policy "reports_delete"   on public.integrity_reports for delete  using (user_id = auth.uid());

-- ============================================================
-- STORAGE BUCKET: user-files  (PRIVATE)
-- ============================================================
insert into storage.buckets (id, name, public)
values ('user-files', 'user-files', false)
on conflict (id) do update set public = false;

drop policy if exists "storage_select"  on storage.objects;
drop policy if exists "storage_insert"  on storage.objects;
drop policy if exists "storage_update"  on storage.objects;
drop policy if exists "storage_delete"  on storage.objects;

create policy "storage_select" on storage.objects
    for select using (
        bucket_id = 'user-files'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

create policy "storage_insert" on storage.objects
    for insert with check (
        bucket_id = 'user-files'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

create policy "storage_update" on storage.objects
    for update using (
        bucket_id = 'user-files'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

create policy "storage_delete" on storage.objects
    for delete using (
        bucket_id = 'user-files'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

-- ============================================================
-- FUNCTION: auto-update updated_at on datasets
-- ============================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists datasets_set_updated_at on public.datasets;
create trigger datasets_set_updated_at
    before update on public.datasets
    for each row execute function public.set_updated_at();

-- ============================================================
-- FUNCTION: delete_my_account
-- Deletes the calling user's row from auth.users which cascades
-- to public.datasets and public.integrity_reports.
-- SECURITY DEFINER so it can delete from auth.users.
-- EXECUTE revoked from public/anon; granted to authenticated only.
-- ============================================================
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    delete from auth.users where id = auth.uid();
end;
$$;

-- Lock down execution permissions
revoke execute on function public.delete_my_account() from public;
revoke execute on function public.delete_my_account() from anon;
grant  execute on function public.delete_my_account() to authenticated;
