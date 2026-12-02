-- Diagnostics and the daily error report (Kimberley, 2 Dec 2026), copied from the Coho Finance Portal.
-- 1. client_errors: browser errors reported by the app through the report-client-error Edge Function.
--    Only system admin (SYS.ADM, role code admin) can read or delete them. Nobody signed in can insert:
--    the Edge Function writes with the secret key.
-- 2. diagnostic_report_runs: one row per daily or test report, so the daily report goes out once per Brisbane day.
-- 3. A pg_cron job calls the daily-error-report Edge Function at 21:00 UTC (7:00 am Brisbane, no daylight saving).
--    Skipped on plain Postgres (CI), where pg_cron and pg_net are not available.

-- ---------- 1. client_errors ----------
create table public.client_errors (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  kind text not null check (kind in ('crash', 'uncaught')),
  message text not null check (char_length(message) <= 1000),
  stack text check (char_length(stack) <= 10000),
  component_stack text check (char_length(component_stack) <= 10000),
  route text check (char_length(route) <= 500),
  url text check (char_length(url) <= 2000),
  app_version text check (char_length(app_version) <= 40),
  user_agent text check (char_length(user_agent) <= 500),
  login_id uuid references public.app_logins(id) on delete set null,
  user_email text check (char_length(user_email) <= 320),
  user_phone text check (char_length(user_phone) <= 40),
  auth_uid uuid,
  ip_hash text check (char_length(ip_hash) <= 128)
);
comment on table public.client_errors is 'Browser errors reported by Coho Drive. System admin (SYS.ADM) only. Written by the report-client-error Edge Function.';

create index client_errors_occurred_at_idx on public.client_errors (occurred_at desc);
-- rate limit look-ups: reports per login, or per IP hash when not signed in, in the last 10 minutes
create index client_errors_login_idx on public.client_errors (login_id, occurred_at desc) where login_id is not null;
create index client_errors_ip_idx on public.client_errors (ip_hash, occurred_at desc) where ip_hash is not null;

alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated;
grant select, delete on public.client_errors to authenticated;
grant select, insert, update, delete on public.client_errors to service_role;
create policy client_errors_admin_select on public.client_errors for select to authenticated using ((select public.is_admin()));
create policy client_errors_admin_delete on public.client_errors for delete to authenticated using ((select public.is_admin()));
-- no insert or update policies on purpose

-- ---------- 2. diagnostic_report_runs ----------
create table public.diagnostic_report_runs (
  id uuid primary key default gen_random_uuid(),
  report_date date not null,                          -- the Brisbane date of the run
  kind text not null check (kind in ('daily', 'test')),
  status text not null default 'sending' check (status in ('sending', 'sent', 'no_errors', 'failed')),
  reports int,
  problems int,
  recipients int,
  error text check (char_length(error) <= 2000),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
comment on table public.diagnostic_report_runs is 'Each daily or test error report. A failed daily run can be retried; otherwise one daily run per Brisbane date.';

-- one daily run per Brisbane date; a failed run does not count, so it can be retried
create unique index diagnostic_report_runs_one_daily on public.diagnostic_report_runs (report_date) where kind = 'daily' and status <> 'failed';
create index diagnostic_report_runs_started_idx on public.diagnostic_report_runs (started_at desc);

alter table public.diagnostic_report_runs enable row level security;
revoke all on public.diagnostic_report_runs from anon, authenticated;
grant select on public.diagnostic_report_runs to authenticated;
grant select, insert, update, delete on public.diagnostic_report_runs to service_role;
create policy diagnostic_report_runs_admin_select on public.diagnostic_report_runs for select to authenticated using ((select public.is_admin()));

-- ---------- 3. daily schedule (Supabase only) ----------
do $$
begin
  if position('pg_cron' in coalesce(current_setting('shared_preload_libraries', true), '')) > 0
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
    create extension if not exists pg_cron;
    -- verify_jwt is off for daily-error-report, so no key is needed here; the function guards itself
    perform cron.schedule('coho-drive-daily-error-report', '0 21 * * *',
      $cmd$select net.http_post(
        url := 'https://fdosognpipepotmxxutr.supabase.co/functions/v1/daily-error-report',
        headers := '{"Content-Type": "application/json"}'::jsonb,
        body := '{}'::jsonb)$cmd$);
  else
    raise notice 'pg_cron or pg_net not available: daily error report schedule skipped';
  end if;
end $$;
