-- Minimal stand-in for Supabase's auth schema so migrations and tests run on plain Postgres (CI and local).
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
create schema auth;
-- Same as hosted Supabase (checked on the live project, 10 Dec 2026): signed-in users can reach auth.uid() directly,
-- for example from a column default or a trigger that is not security definer (timesheet cut-off).
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users(id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
