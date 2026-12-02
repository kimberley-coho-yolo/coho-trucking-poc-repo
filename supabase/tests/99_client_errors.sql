-- Tests: diagnostics (client_errors) and the daily error report runs (2 Dec 2026).
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.as_user(sub text, claims text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', sub, false); perform set_config('request.jwt.claims', claims, false); end $$;

insert into public.app_logins(label, email, role) values ('Diag admin', 'diag-admin@example.com', 'admin'), ('Diag office', 'diag-office@example.com', 'office');

-- the Edge Function writes with the secret key (here: the table owner)
insert into public.client_errors(kind, message, route, app_version, user_email)
values ('crash', 'TypeError: x is undefined', '/docket/:id', 'abc1234', 'driver@example.com'),
       ('uncaught', 'Load failed', '/forms', 'abc1234', null);
select pg_temp.check((select count(*) from public.client_errors where message = 'TypeError: x is undefined') = 1, 'an error report is stored');

do $$ begin
  begin insert into public.client_errors(kind, message) values ('weird', 'x'); raise exception 'FAIL: unknown kind stored';
  exception when check_violation then raise notice 'ok - unknown kind is rejected'; end;
end $$;
do $$ begin
  begin insert into public.client_errors(kind, message) values ('crash', repeat('x', 1001)); raise exception 'FAIL: long message stored';
  exception when check_violation then raise notice 'ok - message over 1000 characters is rejected'; end;
end $$;

-- a non-admin (Office) cannot read or insert
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000041', '{"email":"diag-office@example.com"}');
set role authenticated;
select pg_temp.check(public.app_role() = 'office', 'the Office test login is signed in');
select pg_temp.check((select count(*) from public.client_errors) = 0, 'non-admins cannot read error reports');
select pg_temp.check((select count(*) from public.diagnostic_report_runs) = 0, 'non-admins cannot read report runs');
do $$ begin
  begin insert into public.client_errors(kind, message) values ('crash', 'x'); raise exception 'FAIL: non-admin inserted an error report';
  exception when insufficient_privilege then raise notice 'ok - non-admins cannot insert error reports'; end;
end $$;
do $$ declare n int; begin
  delete from public.client_errors; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: non-admin deleted error reports'; end if;
  raise notice 'ok - non-admins cannot delete error reports';
end $$;
reset role;

-- a driver crew phone cannot read either
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000042', '{"phone":"61400000001"}');
set role authenticated;
select pg_temp.check((select count(*) from public.client_errors) = 0, 'drivers cannot read error reports');
reset role;

-- system admin (SYS.ADM) reads and deletes, but cannot insert from the app
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000040', '{"email":"diag-admin@example.com"}');
set role authenticated;
select pg_temp.check(public.app_role() = 'admin', 'the admin test login is signed in');
select pg_temp.check((select count(*) from public.client_errors) = 2, 'system admin reads error reports');
do $$ begin
  begin insert into public.client_errors(kind, message) values ('crash', 'x'); raise exception 'FAIL: admin inserted directly';
  exception when insufficient_privilege then raise notice 'ok - error reports are only written by the Edge Function'; end;
end $$;
delete from public.client_errors where kind = 'uncaught';
select pg_temp.check((select count(*) from public.client_errors) = 1, 'system admin deletes an error report');
reset role;

-- one daily run per Brisbane date; a failed run can be retried
insert into public.diagnostic_report_runs(report_date, kind, status) values ('2026-12-03', 'daily', 'sent');
do $$ begin
  begin insert into public.diagnostic_report_runs(report_date, kind, status) values ('2026-12-03', 'daily', 'sending'); raise exception 'FAIL: second daily run stored';
  exception when unique_violation then raise notice 'ok - only one daily run per day'; end;
end $$;
insert into public.diagnostic_report_runs(report_date, kind, status) values ('2026-12-04', 'daily', 'failed');
insert into public.diagnostic_report_runs(report_date, kind, status) values ('2026-12-04', 'daily', 'sending');
select pg_temp.check((select count(*) from public.diagnostic_report_runs where report_date = '2026-12-04') = 2, 'a failed daily run can be retried');
insert into public.diagnostic_report_runs(report_date, kind, status) values ('2026-12-03', 'test', 'sent');
select pg_temp.check((select count(*) from public.diagnostic_report_runs where report_date = '2026-12-03') = 2, 'test runs do not block the daily run');

select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000040', '{"email":"diag-admin@example.com"}');
set role authenticated;
select pg_temp.check((select count(*) from public.diagnostic_report_runs) = 4, 'system admin reads report runs');
reset role;

delete from public.client_errors;
delete from public.diagnostic_report_runs;
delete from public.app_logins where email in ('diag-admin@example.com', 'diag-office@example.com');
