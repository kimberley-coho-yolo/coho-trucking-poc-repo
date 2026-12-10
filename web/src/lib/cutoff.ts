// Timesheet cut-off (Kimberley, 10 Dec 2026). Same rule as public.timesheet_lock_at() in
// supabase/migrations/20261210090000_timesheet_cutoff.sql: approved lines from a pay fortnight lock for good at the
// first cut-off (day and Brisbane time) after that fortnight ends. Before then a supervisor can reopen them.
// No active cut-off: approved lines are locked as soon as they are approved.
import type { Row } from './backend';
import { addDays, DAY_NAMES, periodStart, type PeriodSettings } from './forms';

const BRISBANE_OFFSET_H = 10;   // Queensland has no daylight saving

export const activeCutoff = (rules: Row[]): Row | undefined => rules.find(r => r.active);

/** When approved lines from this day lock for good (ISO time, UTC), or null when no cut-off is active. */
export function lockAt(dayIso: string, rule: Row | undefined, s: PeriodSettings): string | null {
  if (!rule || !dayIso) return null;
  const target = DAY_NAMES.indexOf(rule.weekday);
  if (target < 0) return null;
  const nextStart = addDays(periodStart(dayIso, s, 'fortnight'), 14);
  const dow = new Date(nextStart + 'T00:00:00Z').getUTCDay();
  const day = addDays(nextStart, (target - dow + 7) % 7);
  const [h, m] = String(rule.at_time ?? '09:00').split(':').map(Number);
  return new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), h - BRISBANE_OFFSET_H, m || 0)).toISOString();
}

/** Can a supervisor still reopen approved records from this day? */
export function beforeCutoff(dayIso: string, rule: Row | undefined, s: PeriodSettings, now = new Date()): boolean {
  const at = lockAt(dayIso, rule, s);
  return !!at && now.getTime() < new Date(at).getTime();
}

/** "Mon 23 Nov 2026, 9:00am" in Brisbane time, for the screens. */
export function brisbaneLabel(iso: string): string {
  return new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
