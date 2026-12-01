# Prompt for the Coho Drive session (cse_01MnU7zX9oSVc8FSekL3rWm2): diagnostics and daily error report

Paste everything below the line into the Coho Drive session.

---

## What I want

Add **diagnostics and a daily error report email** to Coho Drive, the same as the Coho Finance Portal now has. Both are copied from the PumpShop app (cohopumpshop.com.au). PumpShop emails a "daily error report" every morning listing the browser errors from the last 24 hours.

Before you build anything, read my working rules in the project doc `claude/working-preferences.md` and the Coho Drive status doc `claude/coho-trucking-poc-status.md`. Follow them. In particular:

- Do only what I ask.
- Ask me before changing, adding or removing anything else, and wait for a yes.
- Explain the reasons for every change.
- Quote sources for facts.
- No em dashes.
- I enter all secrets myself.
- Warn me before any paid step if a free route exists.

## The PumpShop emails this copies (two real examples Josh forwarded)

Example 1. Subject: "PumpShop: 4 error reports in the last 24h". From: Coho PumpShop <dispatch@cohopumpshop.com.au>. Sent 7:00 am.

```
PumpShop — daily error report
4 reports, 1 distinct problem, last 24h to 1 Sept 2026, 7:00 am AEST

Load failed
page crashed
4× · last seen 31 Aug 2026, 8:15 am
Page(s): /pcp/:id
Affected: (a staff email)

These are browser crashes caught by the app's error boundaries — the operator saw a "Something went wrong" panel, not a dead page. Full stacks are in the client_errors table (managers/admins) and the Vercel logs under [client-error].

Coho Group · Roma & Brisbane QLD
```

Example 2. Subject: "PumpShop: 1 error report in the last 24h". The problem is "Error: Minified React error #418; ...", labelled "uncaught error, page kept working", "1× · last seen 31 July 2026, 2:53 pm", "Page(s): /dispatch/:id".

(PumpShop's own text contains dashes. Do not copy them. Our wording uses colons instead, as below.)

## What to build in Coho Drive (match the Finance Portal design)

The stack is the same as the Finance Portal: React/Vite/TypeScript with HashRouter, Supabase, and Azure Static Web Apps. Repo: kimberley-coho-yolo/coho-trucking-poc-repo. Supabase project: fdosognpipepotmxxutr.

1. **Error capture in the browser**
   - Add an error boundary around the routes. When a screen crashes, show a "Something went wrong" panel instead of a blank page. It should say the problem has been reported, and offer "Reload the page" and "Go home". Report the error as kind `crash` with the component stack.
   - Add `window` listeners for `error` and `unhandledrejection`. Report these as kind `uncaught`, meaning the page kept working.
   - Turn the screen address after the `#` into a pattern: uuids, numbers and long ids become `:id`. For example, `/docket/3f2a...` becomes `/docket/:id`.
   - Limit repeats: the same problem on the same screen at most once a minute, and at most 20 reports per page load. Reporting must never throw or block the page.
   - Send the short commit id with each report. Use a Vite `define` from `GITHUB_SHA`, falling back to "dev".
   - Coho Drive has an offline outbox for crew phones. If the phone is offline, drop the report or queue it. Never let it block the outbox. Ask me which you'd prefer.

2. **Edge Function `report-client-error`** (verify_jwt off, so errors before sign-in are captured)
   - Validate the body: `kind` is crash or uncaught; message up to 1000 characters; stack and component stack up to 10000 each; route; url; app_version.
   - Work out who it was only from a valid sign-in token (`auth.getUser`), never from the request body. Match the token to `app_logins` by email or mobile.
   - For people who aren't signed in, store a hashed IP.
   - Rate limit: 30 reports per 10 minutes per login, or per IP hash when not signed in.
   - Insert into `client_errors` with the secret key (`SUPABASE_SECRET_KEYS`, `['default']`).
   - Log one line tagged `[client-error]`, so the error shows in Edge Function logs. This is the equivalent of PumpShop's Vercel logs.

3. **Migration**
   - Table `client_errors`: occurred_at, kind, message, stack, component_stack, route, url, app_version, user_agent, login id, email or mobile, auth_uid, ip_hash. Add length checks and indexes on time and on the rate-limit keys.
   - RLS on `client_errors`: only the admin role (SYS.ADM, role code `admin`) can select and delete. There are no insert policies; the Edge Function writes with the secret key.
   - Table `diagnostic_report_runs`, with a unique index so there is only one daily run per Brisbane date.
   - A pg_cron job (`cron.schedule` calling `net.http_post`) to the `daily-error-report` function at `0 21 * * *` UTC, which is 7:00 am Brisbane (no daylight saving). Wrap it so plain Postgres in CI skips it.

4. **Edge Function `daily-error-report`** (verify_jwt off; it is safe because of the guards below)
   - Guards:
     - Never send before 7:00 am Brisbane time.
     - Only one daily report per day. Retry is allowed only after a failed run.
     - A `{ "test": true }` call sends a test report, at most once an hour.
     - It never returns error details.
   - Read the last 24 hours of `client_errors` and group them into distinct problems. The key is kind plus the first line of the message.
   - Order the problems by count, then by most recent.
   - Recipients: every active login with the admin role that has an email address.
   - No email when there were no errors.
   - Send through Gmail SMTP on port 465. The secrets are `SMTP_USER` and `SMTP_PASS`, a Google app password; I enter them. Supabase Edge Functions cannot use ports 25 or 587.
   - Record every run (sent, no errors, failed, with the error text).

5. **Email layout** (identical to the Finance Portal apart from the name)
   - Subject: "Coho Drive: N error report(s) in the last 24h". Prefix "[Test] " for test sends.
   - Title: "Coho Drive: daily error report".
   - Summary: "N reports, M distinct problems, last 24h to 2 Dec 2026, 7:00 am AEST".
   - One block per problem:
     - the message in bold
     - the label "page crashed" in Coho red, or "uncaught error, page kept working" in amber
     - "N× · last seen <date>"
     - "Page(s): ..."
     - "Affected: ..." (email, mobile or login label; "not signed in" if none)
   - Dates in en-AU, Brisbane time, for example "31 Aug 2026, 8:15 am".
   - A note explaining the two labels, saying where full stacks are (Admin > Diagnostics, admin only, and the Edge Function logs under [client-error]).
   - Footer: the Coho split bar (35% Coho Red #EC1B2D, 65% Coho Black #141319) and "Coho Group · Coho Drive".
   - Escape all error text in the HTML.
   - Put the grouping and email code in `supabase/functions/_shared/errorReport.ts`, with an identical copy in `web/src/lib/errorReport.ts`. Add a unit test that fails if the two copies differ. A copy of the Finance Portal version is at the end of this prompt; change "Coho Finance Portal" to "Coho Drive".

6. **Admin > Diagnostics screen** (admin only)
   - Problems from the last 7 days, grouped like the email, with "Show details" listing each occurrence: when, who, screen, version and full stack.
   - The daily report runs table.
   - Buttons: "Send a test report" and "Trigger a test crash". The test crash makes the screen throw while rendering, so the error boundary shows its panel.
   - A "How to use this screen" section.
   - Ask me whether this should be a row in Settings: roles and access (admin only edit), or simply admin only. In the Finance Portal I chose System Admin only.

7. **Tests**
   - Database: errors stored; unknown kind rejected; non-admins cannot read or insert; admin reads and deletes; one daily run per day.
   - Unit: the two copies are identical; route patterns; Brisbane dates ("1 Sept 2026, 7:00 am" for 2026-08-31T21:00:00Z); grouping 4 crashes into 1 problem; the exact email text; HTML escaping; no em dashes; the reporter's repeat limit.
   - Browser: the admin triggers a test crash, sees "Something went wrong", then sees the problem on Diagnostics; an error the page survives shows as "uncaught error, page kept working"; non-admins have no Diagnostics.

8. **Release steps**
   - Write the files into my repo folder. I commit and push.
   - Run the migration workflow.
   - Deploy both functions and check they respond.
   - Tell me to add `SMTP_USER` and `SMTP_PASS` in Supabase > Edge Functions > Secrets.
   - Then send a test report and check `diagnostic_report_runs` and the function logs.
   - Use demo mode for any screenshots so no real emails or records are created.
   - Update all Coho Drive technical documentation (living doc, Word, Excel, draw.io, README) and the project status doc.

## Reference: the Finance Portal's shared report code (copy and rename)

```ts
// Daily error report for the Coho Finance Portal (Kimberley, 1 Dec 2026), modelled on PumpShop's
// "daily error report" emails. Pure logic so it can be unit tested. The web app keeps an identical copy in
// web/src/lib/errorReport.ts (a unit test fails if the two differ).

export type ErrorKind = 'crash' | 'uncaught';
export interface ClientErrorRow {
  occurred_at: string; kind: ErrorKind; message: string; route: string | null; user_email: string | null;
  stack?: string | null; component_stack?: string | null; app_version?: string | null;
}
export interface Problem { message: string; kind: ErrorKind; count: number; lastSeen: string; routes: string[]; affected: string[] }

/** What the person saw: "page crashed" (the "Something went wrong" panel) or the page carried on. */
export const KIND_LABEL: Record<ErrorKind, string> = { crash: 'page crashed', uncaught: 'uncaught error, page kept working' };

/** /suppliers/3f2a...-uuid/edit -> /suppliers/:id/edit. Long numbers and ids become :id so the same page groups together. */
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

export const REPORT_NOTE = 'These are browser errors caught by the portal. "page crashed" means the person saw a "Something went wrong" panel instead of the page (not a dead page); "uncaught error, page kept working" means the page carried on. Full stacks are in System Admin > Diagnostics (the client_errors table, System Admin only) and the Supabase Edge Function logs under [client-error].';

/** Subject, plain text and HTML of the daily report for the 24 hours ending at windowEnd. */
export function buildReport(rows: ClientErrorRow[], windowEnd: string, opts: { test?: boolean } = {}) {
  const problems = groupErrors(rows);
  const n = rows.length;
  const subject = `${opts.test ? '[Test] ' : ''}Coho Finance Portal: ${plural(n, 'error report', 'error reports')} in the last 24h`;
  const summary = `${plural(n, 'report', 'reports')}, ${plural(problems.length, 'distinct problem', 'distinct problems')}, last 24h to ${fmtBrisbane(windowEnd)} AEST`;
  const title = 'Coho Finance Portal: daily error report';
  const testLine = opts.test ? 'This is a test send from System Admin > Diagnostics. It shows the last 24 hours as they are now.' : '';
  const lines = [title, '', ...(testLine ? [testLine, ''] : []), summary, ''];
  for (const p of problems) {
    lines.push(p.message, '', KIND_LABEL[p.kind], '', `${p.count}× · last seen ${fmtBrisbane(p.lastSeen)}`,
      `Page(s): ${p.routes.join(', ') || 'unknown'}`, `Affected: ${p.affected.join(', ') || 'not signed in'}`, '');
  }
  if (!problems.length) lines.push('No errors were reported.', '');
  lines.push(REPORT_NOTE, '', 'Coho Group · Coho Finance Portal');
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
    + p('Coho Group · Coho Finance Portal', `font-size:12px;color:${slate};margin-top:6px;`)
    + '</div></body></html>';
  return { subject, text, html, reports: n, problems: problems.length };
}
```
