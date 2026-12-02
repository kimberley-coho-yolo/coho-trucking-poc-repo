// Daily error report for Coho Drive (Kimberley, 2 Dec 2026), copied from the Coho Finance Portal and modelled on
// PumpShop's "daily error report" emails. Pure logic so it can be unit tested. The Edge Functions keep an identical
// copy in supabase/functions/_shared/errorReport.ts (a unit test fails if the two differ).

export type ErrorKind = 'crash' | 'uncaught';
export interface ClientErrorRow {
  occurred_at: string; kind: ErrorKind; message: string; route: string | null; user_email: string | null;
  stack?: string | null; component_stack?: string | null; app_version?: string | null;
}
export interface Problem { message: string; kind: ErrorKind; count: number; lastSeen: string; routes: string[]; affected: string[] }

/** What the person saw: "page crashed" (the "Something went wrong" panel) or the page carried on. */
export const KIND_LABEL: Record<ErrorKind, string> = { crash: 'page crashed', uncaught: 'uncaught error, page kept working' };

/** /docket/3f2a...-uuid/edit -> /docket/:id/edit. Long numbers and ids become :id so the same page groups together. */
export function normaliseRoute(path: string): string {
  const clean = (path || '/').split(/[?#]/)[0] || '/';
  return clean.split('/').map(s => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || /^\d+$/.test(s)
    || /^[A-Z]{2,4}-\d{4}-\d{3,}$/.test(s) || (s.length >= 20 && /^[A-Za-z0-9_-]+$/.test(s)) ? ':id' : s)).join('/') || '/';
}

/** First line of the message, trimmed, so the same problem from many people groups together. */
export function problemKey(message: string): string {
  return (message || 'Unknown error').split('\n')[0].trim().slice(0, 300) || 'Unknown error';
}

/** Groups error rows into distinct problems: most frequent first, then most recent. */
export function groupErrors(rows: ClientErrorRow[]): Problem[] {
  const map = new Map<string, Problem>();
  for (const r of rows) {
    const message = problemKey(r.message);
    const key = r.kind + '|' + message;
    const p = map.get(key) ?? { message, kind: r.kind, count: 0, lastSeen: r.occurred_at, routes: [], affected: [] };
    p.count++;
    if (r.occurred_at > p.lastSeen) p.lastSeen = r.occurred_at;
    const route = r.route ? normaliseRoute(r.route) : null;
    if (route && !p.routes.includes(route)) p.routes.push(route);
    const who = r.user_email || null;
    if (who && !p.affected.includes(who)) p.affected.push(who);
    map.set(key, p);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen));
}

/** "1 Sept 2026, 7:00 am" in Brisbane time (no daylight saving), the same style as the PumpShop report. */
export function fmtBrisbane(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Brisbane', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')} ${get('dayPeriod').toLowerCase()}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const REPORT_NOTE = 'These are browser errors caught by the app. "page crashed" means the person saw a "Something went wrong" panel instead of the page (not a dead page); "uncaught error, page kept working" means the page carried on. Full stacks are in Admin > Diagnostics (the client_errors table, system admin (SYS.ADM) only) and the Supabase Edge Function logs under [client-error].';

/** Subject, plain text and HTML of the daily report for the 24 hours ending at windowEnd. */
export function buildReport(rows: ClientErrorRow[], windowEnd: string, opts: { test?: boolean } = {}) {
  const problems = groupErrors(rows);
  const n = rows.length;
  const subject = `${opts.test ? '[Test] ' : ''}Coho Drive: ${plural(n, 'error report', 'error reports')} in the last 24h`;
  const summary = `${plural(n, 'report', 'reports')}, ${plural(problems.length, 'distinct problem', 'distinct problems')}, last 24h to ${fmtBrisbane(windowEnd)} AEST`;
  const title = 'Coho Drive: daily error report';
  const testLine = opts.test ? 'This is a test send from Admin > Diagnostics. It shows the last 24 hours as they are now.' : '';
  const lines = [title, '', ...(testLine ? [testLine, ''] : []), summary, ''];
  for (const p of problems) {
    lines.push(p.message, '', KIND_LABEL[p.kind], '', `${p.count}× · last seen ${fmtBrisbane(p.lastSeen)}`,
      `Page(s): ${p.routes.join(', ') || 'unknown'}`, `Affected: ${p.affected.join(', ') || 'not signed in'}`, '');
  }
  if (!problems.length) lines.push('No errors were reported.', '');
  lines.push(REPORT_NOTE, '', 'Coho Group · Coho Drive');
  const text = lines.join('\n');

  const red = '#EC1B2D', black = '#141319', slate = '#6E6E6E', amber = '#B45309';
  const p = (s: string, style: string) => `<p style="margin:0;line-height:1.5;font-family:Arial,sans-serif;${style}">${s}</p>`;
  const blocks = problems.map(pr => `<div style="margin:0 0 16px;padding:4px 0 4px 12px;border-left:3px solid ${pr.kind === 'crash' ? red : amber};">`
    + p(`<b>${esc(pr.message)}</b>`, `font-size:14px;color:${black};margin-bottom:4px;`)
    + p(esc(KIND_LABEL[pr.kind]), `font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:${pr.kind === 'crash' ? red : amber};margin-bottom:6px;`)
    + p(`${pr.count}× · last seen ${esc(fmtBrisbane(pr.lastSeen))}<br>Page(s): ${esc(pr.routes.join(', ') || 'unknown')}<br>Affected: ${esc(pr.affected.join(', ') || 'not signed in')}`, `font-size:13px;color:${slate};`)
    + '</div>').join('');
  const html = '<!DOCTYPE html><html><body style="margin:0;padding:16px;background:#ffffff;">'
    + `<div style="max-width:640px;">`
    + p(`<b>${esc(title)}</b>`, `font-size:14px;color:${black};margin-bottom:4px;`)
    + (testLine ? p(esc(testLine), `font-size:13px;color:${red};margin-bottom:8px;`) : '')
    + p(esc(summary), `font-size:13px;color:${slate};margin-bottom:20px;`)
    + (blocks || p('No errors were reported.', `font-size:13px;color:${slate};margin-bottom:16px;`))
    + p(esc(REPORT_NOTE), `font-size:12px;color:${slate};margin-top:20px;`)
    + `<div style="height:4px;margin-top:16px;background:linear-gradient(to right,${red} 0 35%,${black} 35% 100%);"></div>`
    + p('Coho Group · Coho Drive', `font-size:12px;color:${slate};margin-top:6px;`)
    + '</div></body></html>';
  return { subject, text, html, reports: n, problems: problems.length };
}
