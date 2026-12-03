-- Tests: same sign-in and user rules as the Coho Finance Portal (3 Dec 2026). Run with scripts/test-db.sh
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.as_user(sub text, claims text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', sub, false);
  perform set_config('request.jwt.claims', claims, false);
end $$;

insert into public.app_logins(label, email, role, active) values ('Finance office', 'office.fin@example.com', 'office', true);
insert into public.work_phones(id, phone, label) values ('55555555-0000-0000-0000-0000000000f1', '0400 000 077', 'Crew phone with no login');

-- B. codes only for active logins
select pg_temp.check(not public.can_sign_in(null, '0400 000 077'), 'crew phone with no login gets no code');
select pg_temp.check(not (public.sms_hook_check('61400000077', 'test') ->> 'allowed')::boolean, 'text gate refuses a crew phone with no login');
select pg_temp.check((select reason from public.sms_log where phone = '61400000077' order by created_at desc limit 1) = 'number not registered', 'refusal is logged');
-- own number: 30_sms_hook.sql already used up the hourly limit for 61400000001
insert into public.app_logins(label, phone, role, active) values ('Crew phone with a login', '0400 000 088', 'driver', true);
select pg_temp.check((public.sms_hook_check('61400000088', 'test') ->> 'allowed')::boolean, 'crew phone on an active login still gets a text');

-- C. crew phone numbers: everyone with access reads, only SYS.ADM writes
set role authenticated;
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-0000000000f2', '{"email":"office.fin@example.com"}');
select pg_temp.check(public.app_role() = 'office', 'office login resolves');
select pg_temp.check((select count(*) from public.work_phones where phone = '0400 000 077') = 1, 'office can read crew phones');
do $$ begin
  begin insert into public.work_phones(phone, label) values ('0400 000 078', 'Sneaky'); raise exception 'FAIL: office added a crew phone';
  exception when insufficient_privilege then raise notice 'ok - office cannot add a crew phone'; end;
end $$;
update public.work_phones set phone = '0400 000 079' where phone = '0400 000 077';
select pg_temp.check((select count(*) from public.work_phones where phone = '0400 000 079') = 0, 'office cannot change a crew phone number');
delete from public.work_phones where phone = '0400 000 077';
select pg_temp.check((select count(*) from public.work_phones where phone = '0400 000 077') = 1, 'office cannot delete a crew phone');
do $$ begin
  begin insert into public.app_logins(label, email, role) values ('Sneaky', 'sneaky@example.com', 'admin'); raise exception 'FAIL: office added a login';
  exception when insufficient_privilege then raise notice 'ok - office cannot add a login'; end;
end $$;
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-000000000009', '{"email":"boss@example.com"}');
select pg_temp.check(public.app_role() = 'admin', 'SYS.ADM login resolves');
update public.work_phones set label = 'Crew phone 77' where phone = '0400 000 077';
select pg_temp.check((select label from public.work_phones where phone = '0400 000 077') = 'Crew phone 77', 'SYS.ADM can change a crew phone');
reset role;

-- E. no self-service admin
select pg_temp.check(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'claim_first_admin'), 'claim_first_admin no longer exists');

-- F. no TRUNCATE from the web roles
select pg_temp.check(not has_table_privilege('authenticated', 'public.app_logins', 'truncate'), 'signed-in users cannot truncate logins');
select pg_temp.check(not has_table_privilege('anon', 'public.people', 'truncate'), 'visitors cannot truncate people');
select pg_temp.check(not has_table_privilege('authenticated', 'public.work_phones', 'truncate'), 'signed-in users cannot truncate crew phones');
select pg_temp.check(not has_table_privilege('authenticated', 'public.phone_assignments', 'truncate'), 'signed-in users cannot truncate phone assignments');

delete from public.work_phones where id = '55555555-0000-0000-0000-0000000000f1';
delete from public.app_logins where email = 'office.fin@example.com';
delete from public.app_logins where phone = '0400 000 088';
