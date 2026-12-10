-- Timesheet cut-off (Kimberley, 10 Dec 2026).
-- Accounts and SYS.ADM set one regular cut-off: a day of the week and a time (Brisbane).
--  1. Until the cut-off after a pay fortnight ends, a supervisor (Timesheet approvals) can reopen that fortnight's
--     approved timesheet lines and approved driver timesheet, fix them and approve them again.
--  2. From the cut-off, approved lines and timesheets are locked for good. Only SYS.ADM can change them (as before).
--  3. Lines that are not approved stay open after the cut-off.
--  4. Only one cut-off can be active. Turning one on turns the others off.
--  5. With no active cut-off, approved lines lock the moment they are approved (same as before this change).
-- Pay fortnights come from the timesheet_cycle_anchor setting (fortnights repeat every 14 days from it).
-- Example: fortnight 23 Nov to 6 Dec, cut-off Monday 09:00 -> its approved lines lock at 09:00 Monday 7 Dec.
-- web/src/lib/cutoff.ts works out the same time for the screens and demo mode.

-- ---------- the cut-off rules ----------
create table if not exists public.timesheet_cutoffs (
  id uuid primary key default gen_random_uuid(),
  label text,
  weekday text not null default 'Monday'
    check (weekday in ('Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday')),
  at_time time not null default '09:00',          -- Brisbane time (no daylight saving)
  active boolean not null default false,
  created_at timestamptz default now(), created_by uuid default auth.uid(),
  updated_at timestamptz default now(), updated_by uuid
);
create unique index if not exists timesheet_cutoffs_one_active on public.timesheet_cutoffs ((true)) where active;

-- turning one on turns the others off, so the "one active" rule never gets in the way
-- security definer, like the other triggers that call auth.uid() (for example docket_forms): signed-in users have no direct use of the auth schema.
-- It only turns other cut-offs off as part of a write the row level security policy has already allowed (a refused write rolls this back too).
create or replace function public.timesheet_cutoff_one_active() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active then
    update public.timesheet_cutoffs set active = false where active and id <> new.id;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists t_timesheet_cutoffs_one_active on public.timesheet_cutoffs;
create trigger t_timesheet_cutoffs_one_active before insert or update on public.timesheet_cutoffs
  for each row execute function public.timesheet_cutoff_one_active();
drop trigger if exists t_timesheet_cutoffs_audit on public.timesheet_cutoffs;
create trigger t_timesheet_cutoffs_audit after insert or update or delete on public.timesheet_cutoffs
  for each row execute function public.audit();

-- ---------- who can change it: new function on the Settings screen ----------
insert into public.features(code, label, grp, description, max_level, admin_only_edit, sort) values
  ('timesheet_cutoff', 'Timesheet cut-off', 'Supervision',
   'Read only: see the cut-off. Edit: set the day and time (after each pay fortnight ends) when approved timesheets lock for good. Before it, supervisors can reopen approved timesheets.',
   'edit', false, 62)
on conflict (code) do nothing;
-- other roles have no row, which means hidden (the undetermined role must have none at all)
insert into public.role_permissions(role, feature, access)
select r.code, 'timesheet_cutoff', 'edit' from public.roles r where r.code in ('admin', 'accounts')
on conflict (role, feature) do nothing;

-- everyone signed in can read the cut-off (the timesheet screen shows when lines lock); only "Timesheet cut-off" edit changes it
alter table public.timesheet_cutoffs enable row level security;
drop policy if exists timesheet_cutoffs_read on public.timesheet_cutoffs;
drop policy if exists timesheet_cutoffs_write on public.timesheet_cutoffs;
create policy timesheet_cutoffs_read on public.timesheet_cutoffs for select to authenticated using ((select public.has_access()));
create policy timesheet_cutoffs_write on public.timesheet_cutoffs for all to authenticated
  using ((select public.can_edit('timesheet_cutoff'))) with check ((select public.can_edit('timesheet_cutoff')));
grant select, insert, update, delete on public.timesheet_cutoffs to authenticated;

-- ---------- when a day's approved lines lock for good (null = no active cut-off) ----------
create or replace function public.timesheet_lock_at(p_day date) returns timestamptz
language sql stable set search_path = public as $$
  with s as (
    select coalesce((select (value #>> '{}')::date from public.app_settings where id = 'timesheet_cycle_anchor'), date '2026-11-09') as anchor,
           coalesce((select (value #>> '{}')::int from public.app_settings where id = 'timesheet_week_start'), 1) as week_start
  ), a as (   -- same as anchorFor() in web/src/lib/forms.ts: the anchor moved forward to the week's start day
    select anchor + ((week_start - extract(dow from anchor)::int + 7) % 7) as anchor from s
  ), e as (   -- first day after the pay fortnight that p_day is in
    select anchor + 14 * (floor((p_day - anchor) / 14.0)::int + 1) as next_start from a
  )
  select ((e.next_start + ((array_position(array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'], c.weekday) - 1
           - extract(dow from e.next_start)::int + 7) % 7)) + c.at_time) at time zone 'Australia/Brisbane'
  from e, public.timesheet_cutoffs c where c.active limit 1
$$;
grant execute on function public.timesheet_lock_at(date) to authenticated;

-- true when an approved record from this day can still be reopened by a supervisor
create or replace function public.before_timesheet_cutoff(p_day date) returns boolean
language sql stable set search_path = public as $$
  select coalesce(now() < public.timesheet_lock_at(p_day), false)
$$;
grant execute on function public.before_timesheet_cutoff(date) to authenticated;

-- ---------- timesheet lines: approved lines open to supervisors until the cut-off ----------
create or replace function public.lock_approved() returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'approved' and not public.is_admin() then
    if not public.before_timesheet_cutoff(old.work_date) then
      raise exception 'This timesheet line is approved and locked';
    end if;
    if not public.can_edit('approvals') then
      raise exception 'This timesheet line is approved. Only a supervisor can reopen it before the cut-off.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- ---------- driver timesheets: the same rule (other forms stay locked once approved) ----------
create or replace function public.form_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.version is distinct from old.version then
    raise exception 'This form was changed on another device after you opened it. Tap Reload to get the latest copy, then make your change again.'
      using errcode = '40001';
  end if;
  if old.status = 'approved' and public.app_role() is distinct from 'admin'
     and not (old.form_type = 'driver_timesheet' and public.can_edit('approvals') and public.before_timesheet_cutoff(old.period_start)) then
    raise exception 'This form is approved and locked. Only an admin can change it.' using errcode = '42501';
  end if;
  if new.status in ('approved','returned') and new.status is distinct from old.status and not public.can_edit('approvals') then
    raise exception 'Only someone with Timesheet approvals can approve or return a form.' using errcode = '42501';
  end if;
  if new.status = 'approved' and old.status is distinct from 'approved' then
    new.approved_by := auth.uid(); new.approved_at := now();
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
revoke execute on function public.form_guard() from public, anon, authenticated;
