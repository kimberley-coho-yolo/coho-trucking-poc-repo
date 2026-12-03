-- Same sign-in and user rules as the Coho Finance Portal (Kimberley, 3 Dec 2026).
--
-- B. A sign-in code (email or text) goes only to an email or mobile on an active login. Crew phone numbers on their
--    own no longer qualify: SYS.ADM adds a login for each crew phone that should sign in.
-- C. Only SYS.ADM can add, change or delete crew phone numbers (work_phones), because a number decides who can
--    sign in. Everyone with access can still read them (roster and docket drop-downs).
-- E. claim_first_admin is removed. With sign-in limited to existing logins nobody new could reach it, and a
--    self-service "make me admin" function should not exist. SYS.ADM logins are added only by SYS.ADM.
-- F. TRUNCATE is revoked on the user and staff tables. Row level security does not cover TRUNCATE.

-- ---------- B. sign-in only for active logins ----------
create or replace function public.can_sign_in(p_email text default null, p_phone text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when nullif(trim(coalesce(p_email, '')), '') is not null then exists (
      select 1 from public.app_logins l
      where l.active is not false and l.email is not null and lower(trim(l.email)) = lower(trim(p_email)))
    when public.norm_phone(p_phone) is not null then exists (
      select 1 from public.app_logins l
      where l.active is not false and public.norm_phone(l.phone) = public.norm_phone(p_phone))
    else false
  end
$$;

-- Same checks, limits and logging as 20261124235822_sms_hook.sql; only the "registered" test changes to can_sign_in.
create or replace function public.sms_hook_check(p_phone text, p_provider text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ph text := public.norm_phone(p_phone);
  per_hour int := 5;      -- max codes per phone per hour
  per_day int := 1000;    -- max codes per day across all phones (cost circuit breaker)
  v_id uuid;
begin
  if ph is null or ph !~ '^614\d{8}$' then
    insert into public.sms_log(phone, status, reason, provider) values (coalesce(ph, ''), 'blocked', 'not an Australian mobile', p_provider) returning id into v_id;
    return jsonb_build_object('allowed', false, 'log_id', v_id, 'message', 'Use an Australian mobile number, for example 0400 000 000.');
  end if;
  if not public.can_sign_in(null, ph) then
    insert into public.sms_log(phone, status, reason, provider) values (ph, 'blocked', 'number not registered', p_provider) returning id into v_id;
    return jsonb_build_object('allowed', false, 'log_id', v_id, 'message', 'This number is not set up for Coho Drive. Ask a system admin (SYS.ADM) to add it.');
  end if;
  if (select count(*) from public.sms_log where phone = ph and status in ('pending','sent') and created_at > now() - interval '1 hour') >= per_hour then
    insert into public.sms_log(phone, status, reason, provider) values (ph, 'blocked', 'hourly limit', p_provider) returning id into v_id;
    return jsonb_build_object('allowed', false, 'log_id', v_id, 'message', 'Too many codes for this number. Wait an hour or use email sign-in.');
  end if;
  if (select count(*) from public.sms_log where status in ('pending','sent') and created_at > now() - interval '1 day') >= per_day then
    insert into public.sms_log(phone, status, reason, provider) values (ph, 'blocked', 'daily limit', p_provider) returning id into v_id;
    return jsonb_build_object('allowed', false, 'log_id', v_id, 'message', 'Text sign-in is paused for today. Use email sign-in or call the office.');
  end if;
  insert into public.sms_log(phone, status, provider) values (ph, 'pending', p_provider) returning id into v_id;
  return jsonb_build_object('allowed', true, 'log_id', v_id, 'phone', ph);
end $$;
revoke execute on function public.sms_hook_check(text, text) from public, anon, authenticated;
grant execute on function public.sms_hook_check(text, text) to service_role;

-- ---------- C. crew phone numbers: SYS.ADM only ----------
drop policy if exists work_phones_insert on public.work_phones;
drop policy if exists work_phones_update on public.work_phones;
drop policy if exists work_phones_delete on public.work_phones;
create policy work_phones_insert on public.work_phones for insert to authenticated with check ((select public.can_edit('logins')));
create policy work_phones_update on public.work_phones for update to authenticated using ((select public.can_edit('logins'))) with check ((select public.can_edit('logins')));
create policy work_phones_delete on public.work_phones for delete to authenticated using ((select public.can_edit('logins')));

-- ---------- E. no self-service admin ----------
drop function if exists public.claim_first_admin(text);

-- ---------- F. no TRUNCATE from the web roles ----------
revoke truncate on public.app_logins, public.people, public.work_phones, public.phone_assignments from anon, authenticated;
