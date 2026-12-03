-- Tests: sign-in codes only for emails and mobiles set up in the portal. Run with scripts/test-db.sh
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

insert into public.app_logins(label, email, role, active) values ('Known office', 'Known.Office@example.com', 'office', true);
insert into public.app_logins(label, email, role, active) values ('Waiting', 'waiting@example.com', 'undetermined', true);
insert into public.app_logins(label, email, role, active) values ('Left', 'left@example.com', 'office', false);
insert into public.work_phones(phone, label) values ('0400 000 009', 'Crew phone with no login');

select pg_temp.check(public.can_sign_in('known.office@example.com', null), 'email on a login is allowed (any case)');
select pg_temp.check(public.can_sign_in(' Known.Office@example.com ', null), 'spaces around the email are ignored');
select pg_temp.check(public.can_sign_in('waiting@example.com', null), 'a login waiting for a role can still get a code');
select pg_temp.check(not public.can_sign_in('stranger@example.com', null), 'unknown email is refused');
select pg_temp.check(not public.can_sign_in('left@example.com', null), 'inactive login is refused');
select pg_temp.check(public.can_sign_in(null, '0400 000 001'), 'mobile on a login is allowed');
select pg_temp.check(not public.can_sign_in(null, '+61 400 000 009'), 'crew phone with no login is refused (3 Dec 2026: logins only)');
select pg_temp.check(not public.can_sign_in(null, '0499 999 999'), 'unknown mobile is refused');
select pg_temp.check(not public.can_sign_in('', ''), 'nothing typed is refused');
select pg_temp.check(not public.can_sign_in(null, null), 'null is refused');

select pg_temp.check(public.before_user_created_hook('{"user":{"email":"known.office@example.com","phone":""}}') = '{}'::jsonb, 'hook allows a known email');
select pg_temp.check(public.before_user_created_hook('{"user":{"email":"","phone":"61400000001"}}') = '{}'::jsonb, 'hook allows a known mobile');
select pg_temp.check((public.before_user_created_hook('{"user":{"email":"stranger@example.com","phone":""}}') -> 'error' ->> 'http_code') = '403', 'hook refuses an unknown email');
select pg_temp.check((public.before_user_created_hook('{"user":{"email":"","phone":"61499999999"}}') -> 'error') is not null, 'hook refuses an unknown mobile');

select pg_temp.check(has_function_privilege('anon', 'public.can_sign_in(text, text)', 'execute'), 'the sign-in screen can ask before sign-in');
select pg_temp.check(has_function_privilege('supabase_auth_admin', 'public.before_user_created_hook(jsonb)', 'execute'), 'Supabase Auth can call the hook');
select pg_temp.check(not has_function_privilege('anon', 'public.before_user_created_hook(jsonb)', 'execute'), 'visitors cannot call the hook');
select pg_temp.check(not has_function_privilege('authenticated', 'public.before_user_created_hook(jsonb)', 'execute'), 'signed-in users cannot call the hook');

delete from public.app_logins where email in ('Known.Office@example.com', 'waiting@example.com', 'left@example.com');
delete from public.work_phones where phone = '0400 000 009';
