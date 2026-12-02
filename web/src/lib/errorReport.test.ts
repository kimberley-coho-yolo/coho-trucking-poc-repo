import { describe, expect, it } from 'vitest';
import webCopy from './errorReport.ts?raw';
import functionCopy from '../../../supabase/functions/_shared/errorReport.ts?raw';
import { buildReport, fmtBrisbane, groupErrors, normaliseRoute, REPORT_NOTE, type ClientErrorRow } from './errorReport';

const crash = (occurred_at: string, user_email: string | null = 'driver@example.com'): ClientErrorRow =>
  ({ occurred_at, kind: 'crash', message: 'Load failed', route: '/docket/3f2a1b4c-1234-4abc-8def-0123456789ab', user_email });

describe('daily error report', () => {
  it('the web copy and the Edge Function copy are identical', () => {
    expect(webCopy.length).toBeGreaterThan(1000);
    expect(functionCopy).toBe(webCopy);
  });

  it('turns ids in screen addresses into :id', () => {
    expect(normaliseRoute('/docket/3f2a1b4c-1234-4abc-8def-0123456789ab')).toBe('/docket/:id');
    expect(normaliseRoute('/shift/123/end')).toBe('/shift/:id/end');
    expect(normaliseRoute('/forms/timesheet?x=1')).toBe('/forms/timesheet');
    expect(normaliseRoute('')).toBe('/');
  });

  it('shows dates in Brisbane time', () => {
    expect(fmtBrisbane('2026-08-31T21:00:00Z')).toBe('1 Sept 2026, 7:00 am');
    expect(fmtBrisbane('2026-08-30T22:15:00Z')).toBe('31 Aug 2026, 8:15 am');
  });

  it('groups 4 crashes into 1 problem, most frequent first', () => {
    const rows = [crash('2026-08-30T20:00:00Z'), crash('2026-08-30T22:15:00Z'), crash('2026-08-30T21:00:00Z', null), crash('2026-08-30T19:00:00Z', 'other@example.com'),
      { occurred_at: '2026-08-30T23:00:00Z', kind: 'uncaught' as const, message: 'Minified React error #418\nmore', route: '/forms', user_email: null }];
    const p = groupErrors(rows);
    expect(p.length).toBe(2);
    expect(p[0]).toMatchObject({ message: 'Load failed', kind: 'crash', count: 4, lastSeen: '2026-08-30T22:15:00Z', routes: ['/docket/:id'], affected: ['driver@example.com', 'other@example.com'] });
    expect(p[1]).toMatchObject({ message: 'Minified React error #418', count: 1 });
  });

  it('writes the exact email text', () => {
    const r = buildReport([crash('2026-08-30T20:00:00Z'), crash('2026-08-30T22:15:00Z'), crash('2026-08-30T21:00:00Z'), crash('2026-08-30T19:00:00Z')], '2026-08-31T21:00:00Z');
    expect(r.subject).toBe('Coho Drive: 4 error reports in the last 24h');
    expect(r.text).toBe([
      'Coho Drive: daily error report', '',
      '4 reports, 1 distinct problem, last 24h to 1 Sept 2026, 7:00 am AEST', '',
      'Load failed', '', 'page crashed', '',
      '4× · last seen 31 Aug 2026, 8:15 am', 'Page(s): /docket/:id', 'Affected: driver@example.com', '',
      REPORT_NOTE, '', 'Coho Group · Coho Drive'].join('\n'));
    expect(r.reports).toBe(4);
    expect(r.problems).toBe(1);
    expect(buildReport([crash('2026-08-30T20:00:00Z')], '2026-08-31T21:00:00Z', { test: true }).subject).toBe('[Test] Coho Drive: 1 error report in the last 24h');
  });

  it('escapes error text in the HTML', () => {
    const r = buildReport([{ occurred_at: '2026-08-30T20:00:00Z', kind: 'uncaught', message: '<img src=x onerror="alert(1)"> & more', route: '/', user_email: '<b>x</b>' }], '2026-08-31T21:00:00Z');
    expect(r.html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; more');
    expect(r.html).not.toContain('<img');
    expect(r.html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('has no em dashes', () => {
    for (const test of [false, true]) {
      const r = buildReport([crash('2026-08-30T20:00:00Z')], '2026-08-31T21:00:00Z', { test });
      for (const s of [r.subject, r.text, r.html]) expect(s).not.toMatch(/—/);
    }
    expect(webCopy).not.toMatch(/—/);
  });
});
