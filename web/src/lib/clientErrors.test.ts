import { beforeEach, describe, expect, it } from 'vitest';
import type { ClientErrorReport } from './backend';
import { describeError, ErrorReporter, MAX_QUEUE, QUEUE_KEY, routePattern } from './clientErrors';
import { DemoBackend } from './demoBackend';

function storage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}
function setup(opts: { online?: boolean; fail?: boolean } = {}) {
  const sent: ClientErrorReport[] = [];
  const state = { online: opts.online ?? true, fail: opts.fail ?? false, t: 1_000_000, hash: '#/docket/3f2a1b4c-1234-4abc-8def-0123456789ab' };
  const store = storage();
  const r = new ErrorReporter({
    send: async rep => { if (state.fail) throw new Error('Failed to fetch'); sent.push(rep); },
    storage: store, isOnline: () => state.online, now: () => state.t,
    location: () => ({ hash: state.hash, href: 'https://example.test/' + state.hash }), version: 'abc1234',
  });
  return { r, sent, state, store };
}
const tick = () => new Promise(res => setTimeout(res, 0));

describe('browser error reporter', () => {
  it('reports the screen as a pattern with the version', async () => {
    const { r, sent } = setup();
    r.report('uncaught', new TypeError('x is undefined'));
    await tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'uncaught', message: 'TypeError: x is undefined', route: '/docket/:id', app_version: 'abc1234' });
    expect(routePattern('#/forms/timesheet?week=2')).toBe('/forms/timesheet');
    expect(routePattern('')).toBe('/');
  });

  it('sends the same problem on the same screen at most once a minute', async () => {
    const { r, sent, state } = setup();
    expect(r.report('crash', new Error('Boom'))).toBe(true);
    state.t += 30_000;
    expect(r.report('crash', new Error('Boom'))).toBe(false);
    state.hash = '#/forms';
    expect(r.report('crash', new Error('Boom'))).toBe(true);    // another screen counts separately
    state.hash = '#/docket/3f2a1b4c-1234-4abc-8def-0123456789ab';
    state.t += 31_000;
    expect(r.report('crash', new Error('Boom'))).toBe(true);
    await tick();
    expect(sent).toHaveLength(3);
  });

  it('sends at most 20 reports per page load', async () => {
    const { r, sent } = setup();
    for (let i = 0; i < 25; i++) r.report('uncaught', new Error('Problem ' + i));
    await tick();
    expect(sent).toHaveLength(20);
  });

  it('with no signal keeps reports on the phone and sends them, oldest first, when signal is back', async () => {
    const { r, sent, state } = setup({ online: false });
    r.report('uncaught', new Error('First'));
    r.report('crash', new Error('Second'));
    await tick();
    expect(sent).toHaveLength(0);
    expect(r.queued().map(q => q.message)).toEqual(['Error: First', 'Error: Second']);
    state.online = true;
    await r.flush();
    expect(sent.map(q => q.message)).toEqual(['Error: First', 'Error: Second']);
    expect(r.queued()).toHaveLength(0);
  });

  it('keeps a report that could not reach the server, and keeps at most 20 (oldest dropped)', async () => {
    const { r, state, store } = setup({ fail: true });
    r.report('uncaught', new Error('Lost signal'));
    await tick();
    expect(r.queued()).toHaveLength(1);
    store.setItem(QUEUE_KEY, JSON.stringify(Array.from({ length: MAX_QUEUE }, (_, i) => ({ kind: 'uncaught', message: 'Old ' + i }))));
    state.online = false;
    r.report('crash', new Error('Newest'));
    const q = r.queued();
    expect(q).toHaveLength(MAX_QUEUE);
    expect(q[0].message).toBe('Old 1');
    expect(q[MAX_QUEUE - 1].message).toBe('Error: Newest');
  });

  it('never throws, whatever was thrown', () => {
    const r = new ErrorReporter({ send: () => { throw new Error('broken'); }, storage: null, location: () => { throw new Error('no location'); } });
    expect(() => r.report('uncaught', undefined)).not.toThrow();
    expect(describeError('plain text')).toEqual({ message: 'plain text', stack: null });
    expect(describeError({ code: 1 }).message).toBe('{"code":1}');
  });
});

describe('demo diagnostics', () => {
  beforeEach(() => localStorage.clear());
  const report: ClientErrorReport = { kind: 'crash', message: 'Error: Boom', stack: 'at x', component_stack: null, route: '/forms', url: null, app_version: 'dev' };

  it('only system admin (SYS.ADM) sees error reports and report runs', async () => {
    const b = new DemoBackend();
    await b.verifyCode({ email: 'office@demo.local' }, '123456');
    await b.reportClientError(report);
    expect(await b.listClientErrors('2000-01-01T00:00:00Z')).toEqual([]);
    await expect(b.sendTestReport()).rejects.toThrow('system admin');
    await b.verifyCode({ email: 'admin@demo.local' }, '123456');
    const rows = await b.listClientErrors('2000-01-01T00:00:00Z');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'crash', user_email: 'office@demo.local', login_label: 'Demo office' });
  });

  it('a test report is recorded at most once an hour', async () => {
    const b = new DemoBackend();
    await b.verifyCode({ email: 'admin@demo.local' }, '123456');
    await b.reportClientError(report);
    expect((await b.sendTestReport()).status).toBe('sent');
    expect((await b.sendTestReport()).status).toBe('skipped');
    expect(await b.listReportRuns()).toMatchObject([{ kind: 'test', status: 'sent', reports: 1, problems: 1, recipients: 1 }]);
  });
});
