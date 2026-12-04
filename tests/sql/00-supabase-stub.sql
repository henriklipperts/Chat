-- Attrappen für die Teile von Supabase, die die Migrationen brauchen (nur für Tests auf einem leeren Postgres).
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_storage_admin nologin;
grant anon, authenticated, service_role to postgres;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb default '{}'::jsonb,
  banned_until timestamptz,
  encrypted_password text,
  email_confirmed_at timestamptz,
  created_at timestamptz default now()
);
create table auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  provider text,
  provider_id text,
  identity_data jsonb
);
-- pgcrypto liegt bei Supabase im Schema extensions
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  owner uuid,
  owner_id text,
  metadata jsonb,
  created_at timestamptz default now()
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language plpgsql immutable as $$
declare _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts,1)-1];
end $$;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;

create publication supabase_realtime;

create schema supabase_functions;
create function supabase_functions.http_request() returns trigger language plpgsql as $$ begin return new; end $$;

-- Wie Supabase: neue Tabellen und Funktionen in public bekommen automatisch Rechte für anon/authenticated/service_role
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
-- Funktionen bekommen hier bewusst KEIN automatisches Recht für authenticated: im echten Projekt fehlte es
-- (migration-18 hat das übersehen und damit alle Chats unsichtbar gemacht). So fallen fehlende GRANTs in den Tests auf.
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
