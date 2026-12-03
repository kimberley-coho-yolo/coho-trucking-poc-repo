-- Sign-in codes go only to emails and mobiles already set up in the portal (Kimberley, 3 Dec 2026).
--
-- 1. can_sign_in: the sign-in screen asks this before it sends a code. True when the email or mobile is on an
--    active login (Admin > Logins and roles), or the mobile is an active crew phone (the same rule the
--    Send SMS hook already uses for texts).
-- 2. before_user_created_hook: Supabase Auth calls this before it creates a new sign-in account, so a code
--    cannot be requested for an unknown email by going around the screen. It must be switched on in the
--    dashboard: Authentication > Hooks > Before User Created > Postgres > public.before_user_created_hook.

create or replace function public.can_sign_in(p_email text default null, p_phone text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when nullif(trim(coalesce(p_email, '')), '') is not null then exists (
      select 1 from public.app_logins l
      where l.active is not false and l.email is not null and lower(trim(l.email)) = lower(trim(p_email)))
    when public.norm_phone(p_phone) is not null then exists (
      select 1 from public.app_logins l
      where l.active is not false and public.norm_phone(l.phone) = public.norm_phone(p_phone))
      or exists (
      select 1 from public.work_phones w
      where w.active is not false and public.norm_phone(w.phone) = public.norm_phone(p_phone))
    else false
  end
$$;
revoke execute on function public.can_sign_in(text, text) from public;
-- anon: the sign-in screen asks before anyone is signed in
grant execute on function public.can_sign_in(text, text) to anon, authenticated;

create or replace function public.before_user_created_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.can_sign_in(event -> 'user' ->> 'email', event -> 'user' ->> 'phone') then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403,
    'message', 'This email or mobile is not set up for Coho Drive. Ask a system admin (SYS.ADM) to add it.'));
end $$;
revoke execute on function public.before_user_created_hook(jsonb) from public, anon, authenticated;
grant execute on function public.before_user_created_hook(jsonb) to supabase_auth_admin;
