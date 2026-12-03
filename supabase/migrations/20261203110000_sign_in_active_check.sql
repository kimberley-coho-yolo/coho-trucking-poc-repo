-- Every sign-in and every token refresh checks the email or mobile is still on an active login (Kimberley, 3 Dec 2026).
--
-- Supabase Auth calls this before it issues a token: when a code is entered, and again each time the app refreshes
-- its token (about once an hour). If SYS.ADM deactivates or deletes the login, the next sign-in is refused and a
-- device already signed in is signed out at its next refresh. Same rule as can_sign_in (20261203090000).
-- It must be switched on in the dashboard:
--   Authentication > Hooks > Customize Access Token (JWT) Claims > Postgres > public.custom_access_token_hook
-- Security definer: Supabase Auth's own database role cannot read app_logins through row level security.

create or replace function public.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.can_sign_in(event -> 'claims' ->> 'email', event -> 'claims' ->> 'phone') then
    return event;   -- claims unchanged
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403,
    'message', 'This email or mobile is no longer set up for Coho Drive. Ask a system admin (SYS.ADM).'));
end $$;
revoke execute on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
