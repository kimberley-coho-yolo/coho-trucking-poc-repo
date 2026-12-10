import { beforeEach, describe, expect, it } from 'vitest';
import { activeCutoff, beforeCutoff, lockAt } from './cutoff';
import { DEFAULT_PERIOD } from './forms';
import { DemoBackend } from './demoBackend';

// Same cases as supabase/tests/99d_timesheet_cutoff.sql. Fixed dates, so nothing depends on today or the time zone.
const monday9 = { weekday: 'Monday', at_time: '09:00:00', active: true };
const s = DEFAULT_PERIOD;   // fortnights from Monday 9 Nov 2026

describe('timesheet cut-off time', () => {
  it('locks at the first cut-off after the pay fortnight ends (Brisbane time)', () => {
    expect(lockAt('2026-11-10', monday9, s)).toBe('2026-11-22T23:00:00.000Z');   // 09:00 Mon 23 Nov Brisbane
    expect(lockAt('2026-11-22', monday9, s)).toBe('2026-11-22T23:00:00.000Z');
    expect(lockAt('2026-11-23', monday9, s)).toBe('2026-12-06T23:00:00.000Z');
    expect(lockAt('2026-11-10', { weekday: 'Wednesday', at_time: '12:00' }, s)).toBe('2026-11-25T02:00:00.000Z');
    expect(lockAt('2020-01-07', monday9, s)).toBe('2020-01-12T23:00:00.000Z');
  });
  it('no active cut-off: no lock time and no reopening', () => {
    expect(activeCutoff([{ ...monday9, active: false }])).toBeUndefined();
    expect(lockAt('2026-11-10', undefined, s)).toBeNull();
    expect(beforeCutoff('2026-11-10', undefined, s)).toBe(false);
  });
  it('can reopen only before the cut-off', () => {
    expect(beforeCutoff('2026-11-10', monday9, s, new Date('2026-11-22T22:59:00Z'))).toBe(true);
    expect(beforeCutoff('2026-11-10', monday9, s, new Date('2026-11-22T23:00:00Z'))).toBe(false);
  });
});

describe('timesheet cut-off in demo mode (same rules as the database)', () => {
  beforeEach(() => localStorage.clear());
  const as = async (email: string) => { const b = new DemoBackend(); await b.verifyCode({ email }, '123456'); return b; };

  it('Accounts sets it, only one is active, and a supervisor cannot change it', async () => {
    const acc = await as('accounts@demo.local');
    const a = await acc.save('timesheet_cutoffs', { weekday: 'Monday', at_time: '09:00', active: true });
    await acc.save('timesheet_cutoffs', { weekday: 'Wednesday', at_time: '12:00', active: true });
    const rows = await acc.list('timesheet_cutoffs');
    expect(rows.filter(r => r.active).map(r => r.weekday)).toEqual(['Wednesday']);
    const sup = await as('supervisor@demo.local');
    expect(await sup.list('timesheet_cutoffs')).toHaveLength(2);
    await expect(sup.save('timesheet_cutoffs', { id: a.id, active: true })).rejects.toThrow();
  });

  it('supervisors reopen approved lines before the cut-off, not after it; drivers never', async () => {
    const acc = await as('accounts@demo.local');
    await acc.save('timesheet_cutoffs', { weekday: 'Monday', at_time: '09:00', active: true });
    const sup = await as('supervisor@demo.local');
    const future = await sup.save('timesheet_lines', { work_date: '2031-01-07', status: 'approved', total_hours: 10 });
    const past = await sup.save('timesheet_lines', { work_date: '2020-01-07', status: 'approved', total_hours: 10 });
    await expect(sup.save('timesheet_lines', { id: future.id, status: 'submitted' })).resolves.toMatchObject({ status: 'submitted' });
    await expect(sup.save('timesheet_lines', { id: past.id, status: 'submitted' })).rejects.toThrow();
    const sheet = await sup.save('form_submissions', { form_type: 'driver_timesheet', period_start: '2031-01-06', status: 'submitted' });
    const approved = await sup.save('form_submissions', { id: sheet.id, status: 'approved' });
    await expect(sup.save('form_submissions', { id: sheet.id, version: approved.version, status: 'submitted' })).resolves.toMatchObject({ status: 'submitted' });
    await sup.save('timesheet_lines', { id: future.id, status: 'approved' });
    const driver = new DemoBackend(); await driver.verifyCode({ phone: '0400 000 001' }, '123456');
    await expect(driver.save('timesheet_lines', { id: future.id, total_hours: 12 })).rejects.toThrow();
  });

  it('with no active cut-off, approved lines stay locked as before', async () => {
    const sup = await as('supervisor@demo.local');
    const line = await sup.save('timesheet_lines', { work_date: '2031-01-07', status: 'approved' });
    await expect(sup.save('timesheet_lines', { id: line.id, status: 'submitted' })).rejects.toThrow();
  });
});
