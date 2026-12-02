// Emails the Coho Drive daily error report to every active system admin (SYS.ADM) login with an email address
// (Kimberley, 2 Dec 2026). Called by pg_cron at 21:00 UTC (7:00 am Brisbane), and by Admin > Diagnostics with
// { "test": true } for a test send. verify_jwt is off; these guards keep it safe:
//   - a daily report never goes out before 7:00 am Brisbane time
//   - one daily report per Brisbane date (a unique index); a retry is allowed only after a failed run
//   - a test report at most once an hour
//   - it never returns error details (they are kept in diagnostic_report_runs)
// No email is sent when there were no errors (test sends always go, so the layout can be checked).
// Sends through Gmail SMTP on port 465 (Edge Functions cannot use ports 25 or 587).
// Secrets Kimberley enters in Supabase > Edge Functions > Secrets: SMTP_USER and SMTP_PASS (a Google app password).
// SUPABASE_URL and SUPABASE_SECRET_KEYS are provided automatically.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';
import { buildReport, type ClientErrorRow } from '../_shared/errorReport.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function secretKey(): string {
  try { return JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}')['default'] ?? ''; } catch { return ''; }
}

/** Brisbane date (YYYY-MM-DD) and hour (0 to 23). Brisbane has no daylight saving. */
function brisbane(d: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let test = false;
  try { test = (await req.json())?.test === true; } catch { /* empty body = daily run */ }

  const db = createClient(env('SUPABASE_URL'), secretKey(), { auth: { persistSession: false } });
  const now = new Date();
  const bne = brisbane(now);
  let runId: string | null = null;
  try {
    if (test) {
      const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
      const { count } = await db.from('diagnostic_report_runs').select('id', { count: 'exact', head: true })
        .eq('kind', 'test').neq('status', 'failed').gte('started_at', hourAgo);
      if ((count ?? 0) > 0) return json({ status: 'skipped', reason: 'A test report was sent in the last hour.' });
    } else if (bne.hour < 7) {
      return json({ status: 'skipped', reason: 'Too early: the daily report goes out from 7:00 am Brisbane time.' });
    }

    // claim the run; for a daily run the unique index stops a second one on the same Brisbane date
    const { data: run, error: claimErr } = await db.from('diagnostic_report_runs')
      .insert({ report_date: bne.date, kind: test ? 'test' : 'daily', status: 'sending' }).select('id').single();
    if (claimErr) {
      if (claimErr.code === '23505') return json({ status: 'skipped', reason: 'Today\'s report has already been sent.' });
      throw new Error(claimErr.message);
    }
    runId = run.id;

    const since = new Date(now.getTime() - 86_400_000).toISOString();
    const { data: errs, error: readErr } = await db.from('client_errors')
      .select('occurred_at, kind, message, route, user_email, user_phone, app_version, login:app_logins(label)')
      .gte('occurred_at', since).order('occurred_at', { ascending: false }).limit(5000);
    if (readErr) throw new Error(readErr.message);
    // "Affected": email, then mobile, then the login's label
    const rows: ClientErrorRow[] = (errs ?? []).map((e: any) => ({
      occurred_at: e.occurred_at, kind: e.kind, message: e.message, route: e.route, app_version: e.app_version,
      user_email: e.user_email ?? e.user_phone ?? e.login?.label ?? null,
    }));

    if (!rows.length && !test) {
      await db.from('diagnostic_report_runs').update({ status: 'no_errors', reports: 0, problems: 0, recipients: 0, finished_at: new Date().toISOString() }).eq('id', runId);
      return json({ status: 'no_errors' });
    }

    const { data: admins, error: adminErr } = await db.from('app_logins').select('email').eq('role', 'admin')
      .or('active.is.null,active.eq.true').not('email', 'is', null);
    if (adminErr) throw new Error(adminErr.message);
    const to = [...new Set((admins ?? []).map(a => String(a.email).trim().toLowerCase()).filter(Boolean))];
    if (!to.length) throw new Error('No active system admin (SYS.ADM) login has an email address.');
    if (!env('SMTP_USER') || !env('SMTP_PASS')) throw new Error('SMTP_USER and SMTP_PASS are not set.');

    const report = buildReport(rows, now.toISOString(), { test });
    const mail = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') } });
    await mail.sendMail({ from: `Coho Drive <${env('SMTP_USER')}>`, to: to.join(', '), subject: report.subject, text: report.text, html: report.html });

    await db.from('diagnostic_report_runs').update({ status: 'sent', reports: report.reports, problems: report.problems, recipients: to.length, finished_at: new Date().toISOString() }).eq('id', runId);
    return json({ status: 'sent' });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 2000);
    console.error('[daily-error-report] failed:', msg);
    if (runId) await db.from('diagnostic_report_runs').update({ status: 'failed', error: msg, finished_at: new Date().toISOString() }).eq('id', runId);
    return json({ status: 'failed' }, 500);
  }
});
