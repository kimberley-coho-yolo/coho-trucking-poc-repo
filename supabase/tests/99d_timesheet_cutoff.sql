-- Tests: timesheet cut-off (Kimberley, 10 Dec 2026). Accounts and SYS.ADM set one cut-off (a day and time after each pay fortnight); until it,
-- supervisors can reopen approved timesheets; from it, approved lines are locked for good.
-- Dates are fixed (2020 is long past, 2031 is far ahead), so nothing depends on today's date or time zone.
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.as_user(sub text, claims text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', sub, false); perform set_config('request.jwt.claims', claims, false); end $$;

insert into public.app_logins(label, email, role) values ('Cut-off accounts', 'cutoff-accounts@example.com', 'accounts'),
                                                          ('Cut-off supervisor', 'cutoff-sup@example.com', 'supervisor');
update public.app_settings set value = '"2026-11-09"' where id = 'timesheet_cycle_anchor';
update public.app_settings set value = '1' where id = 'timesheet_week_start';
delete from public.timesheet_cutoffs;

select pg_temp.check(public.access_for('accounts', 'timesheet_cutoff') = 'edit' and public.access_for('supervisor', 'timesheet_cutoff') = 'hidden'
  and public.access_for('driver', 'timesheet_cutoff') = 'hidden', 'only Accounts (and SYS.ADM) can set the cut-off');

-- Accounts sets the cut-off; a second active one turns the first off
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000051', '{"email":"cutoff-accounts@example.com"}');
set role authenticated;
insert into public.timesheet_cutoffs(id, label, weekday, at_time, active) values
  ('77777777-0000-0000-0000-000000000001', 'Monday 9am', 'Monday', '09:00', true);
select pg_temp.check(public.timesheet_lock_at('2026-11-10') = timestamptz '2026-11-23 09:00+10',
  'a day in the 9 to 22 Nov fortnight locks at 09:00 Monday 23 Nov (Brisbane)');
select pg_temp.check(public.timesheet_lock_at('2026-11-22') = timestamptz '2026-11-23 09:00+10', 'the last day of the fortnight locks at the same cut-off');
select pg_temp.check(public.timesheet_lock_at('2026-11-23') = timestamptz '2026-12-07 09:00+10', 'the next fortnight locks two weeks later');
insert into public.timesheet_cutoffs(id, label, weekday, at_time, active) values
  ('77777777-0000-0000-0000-000000000002', 'Wednesday noon', 'Wednesday', '12:00', true);
select pg_temp.check((select count(*) from public.timesheet_cutoffs where active) = 1
  and (select active from public.timesheet_cutoffs where id = '77777777-0000-0000-0000-000000000002'), 'only one cut-off is active: the newest');
select pg_temp.check(public.timesheet_lock_at('2026-11-10') = timestamptz '2026-11-25 12:00+10', 'Wednesday 12:00 after the fortnight ends');
update public.timesheet_cutoffs set active = true where id = '77777777-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) from public.timesheet_cutoffs where active) = 1, 'switching back still leaves one active');
reset role;

-- a supervisor cannot change the cut-off, but can read it
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000052', '{"email":"cutoff-sup@example.com"}');
set role authenticated;
select pg_temp.check((select count(*) from public.timesheet_cutoffs) = 2, 'supervisors can see the cut-off');
do $$ begin
  begin insert into public.timesheet_cutoffs(weekday, active) values ('Friday', true);
    raise exception 'FAIL: a supervisor set the cut-off';
  exception when insufficient_privilege then raise notice 'ok - a supervisor cannot set the cut-off'; end;
end $$;
reset role;

-- approved lines: one before its cut-off (2031), one after it (2020), for crew phone 1's person
insert into public.timesheet_lines(id, person_id, work_date, status, total_hours) values
  ('66666666-0000-0000-0000-000000000001', '44444444-0000-0000-0000-000000000001', '2031-01-07', 'approved', 10),
  ('66666666-0000-0000-0000-000000000002', '44444444-0000-0000-0000-000000000001', '2020-01-07', 'approved', 10);
insert into public.form_submissions(id, form_type, person_id, period_start, status) values
  ('66666666-0000-0000-0000-000000000011', 'driver_timesheet', '44444444-0000-0000-0000-000000000001', '2031-01-06', 'submitted'),
  ('66666666-0000-0000-0000-000000000012', 'land_fire_risk', '44444444-0000-0000-0000-000000000001', '2031-01-06', 'submitted');
update public.form_submissions set status = 'approved' where id in ('66666666-0000-0000-0000-000000000011', '66666666-0000-0000-0000-000000000012');

-- the driver cannot reopen an approved line, even before the cut-off
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000003', '{"phone":"61400000001"}');
set role authenticated;
do $$ begin
  begin update public.timesheet_lines set total_hours = 12 where id = '66666666-0000-0000-0000-000000000001';
    raise exception 'FAIL: driver changed an approved line';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok - drivers cannot change approved lines'; end;
end $$;
reset role;

-- the supervisor reopens before the cut-off, but not after it
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000052', '{"email":"cutoff-sup@example.com"}');
set role authenticated;
update public.timesheet_lines set status = 'submitted', approved_by = null, approved_at = null where id = '66666666-0000-0000-0000-000000000001';
select pg_temp.check((select status from public.timesheet_lines where id = '66666666-0000-0000-0000-000000000001') = 'submitted',
  'a supervisor can reopen an approved line before the cut-off');
update public.form_submissions set status = 'submitted' where id = '66666666-0000-0000-0000-000000000011';
select pg_temp.check((select status from public.form_submissions where id = '66666666-0000-0000-0000-000000000011') = 'submitted',
  'and reopen the approved driver timesheet');
do $$ begin
  begin update public.timesheet_lines set status = 'submitted' where id = '66666666-0000-0000-0000-000000000002';
    raise exception 'FAIL: a line past its cut-off was reopened';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok - approved lines past the cut-off are locked for good'; end;
end $$;
do $$ begin
  begin update public.form_submissions set status = 'submitted' where id = '66666666-0000-0000-0000-000000000012';
    raise exception 'FAIL: an approved checklist was reopened';
  exception when insufficient_privilege then raise notice 'ok - other approved forms stay locked'; end;
end $$;
update public.timesheet_lines set status = 'approved' where id = '66666666-0000-0000-0000-000000000001';
reset role;

-- Accounts (finance) can reopen on the Approvals screen before the cut-off too
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000051', '{"email":"cutoff-accounts@example.com"}');
set role authenticated;
update public.timesheet_lines set status = 'submitted', approved_by = null, approved_at = null where id = '66666666-0000-0000-0000-000000000001';
select pg_temp.check((select status from public.timesheet_lines where id = '66666666-0000-0000-0000-000000000001') = 'submitted',
  'Accounts can reopen an approved line before the cut-off');
update public.timesheet_lines set status = 'approved' where id = '66666666-0000-0000-0000-000000000001';
reset role;

-- with no active cut-off, approved lines lock as soon as they are approved (as before)
update public.timesheet_cutoffs set active = false;
select pg_temp.check(public.timesheet_lock_at('2031-01-07') is null, 'no active cut-off: no lock time');
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000052', '{"email":"cutoff-sup@example.com"}');
set role authenticated;
do $$ begin
  begin update public.timesheet_lines set status = 'submitted' where id = '66666666-0000-0000-0000-000000000001';
    raise exception 'FAIL: reopened with no cut-off set';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok - with no cut-off, approved lines stay locked'; end;
end $$;
reset role;

select pg_temp.check((select count(*) from public.audit_log where table_name = 'timesheet_cutoffs') >= 3, 'cut-off changes are in the audit log');

-- clean up
delete from public.timesheet_lines where id in ('66666666-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000002');
delete from public.form_submissions where id in ('66666666-0000-0000-0000-000000000011', '66666666-0000-0000-0000-000000000012');
delete from public.timesheet_cutoffs;
delete from public.app_logins where email in ('cutoff-accounts@example.com', 'cutoff-sup@example.com');
