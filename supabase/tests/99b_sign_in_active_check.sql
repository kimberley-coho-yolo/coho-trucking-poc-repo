-- Tests: every sign-in and token refresh checks the login is still active. Run with scripts/test-db.sh
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

insert into public.app_logins(label, email, role, active) values ('Active office', 'active.office@example.com', 'office', true);
insert into public.app_logins(label, email, role, active) values ('Gone office', 'gone.office@example.com', 'office', false);

select pg_temp.check(public.custom_access_token_hook('{"user_id":"00000000-0000-0000-0000-000000000001","claims":{"email":"Active.Office@example.com","phone":"","role":"authenticated"}}')
  -> 'claims' ->> 'email' = 'Active.Office@example.com', 'active email keeps its token claims unchanged');
select pg_temp.check(public.custom_access_token_hook('{"user_id":"00000000-0000-0000-0000-000000000002","claims":{"email":"","phone":"61400000001","role":"authenticated"}}')
  -> 'claims' ->> 'phone' = '61400000001', 'active crew mobile gets its token');
select pg_temp.check((public.custom_access_token_hook('{"claims":{"email":"gone.office@example.com","phone":""}}') -> 'error' ->> 'http_code') = '403', 'deactivated login is refused');
select pg_temp.check((public.custom_access_token_hook('{"claims":{"email":"stranger@example.com","phone":""}}') -> 'error') is not null, 'unknown email is refused');
select pg_temp.check((public.custom_access_token_hook('{"claims":{"email":"","phone":"61499999999"}}') -> 'error') is not null, 'unknown mobile is refused');
select pg_temp.check((public.custom_access_token_hook('{"claims":{}}') -> 'error') is not null, 'no email or mobile is refused');

update public.app_logins set active = false where email = 'active.office@example.com';
select pg_temp.check((public.custom_access_token_hook('{"claims":{"email":"active.office@example.com","phone":""}}') -> 'error') is not null, 'refused at the next refresh once SYS.ADM deactivates the login');

select pg_temp.check(has_function_privilege('supabase_auth_admin', 'public.custom_access_token_hook(jsonb)', 'execute'), 'Supabase Auth can call the hook');
select pg_temp.check(not has_function_privilege('anon', 'public.custom_access_token_hook(jsonb)', 'execute'), 'visitors cannot call the hook');
select pg_temp.check(not has_function_privilege('authenticated', 'public.custom_access_token_hook(jsonb)', 'execute'), 'signed-in users cannot call the hook');

delete from public.app_logins where email in ('active.office@example.com', 'gone.office@example.com');
