// Admin > Diagnostics (system admin (SYS.ADM) only): browser errors from the last 7 days, grouped like the daily
// error report email, with every occurrence and its full stack; the daily report runs; a test send and a test crash.
import { useEffect, useState } from 'react';
import { backend, type Row } from '../lib/backend';
import { fmtBrisbane, groupErrors, KIND_LABEL, problemKey, type ClientErrorRow, type Problem } from '../lib/errorReport';
import { errText, Page, useToast } from '../components/ui';

const DAYS = 7;
const who = (r: Row): string | null => r.user_email ?? r.user_phone ?? r.login_label ?? null;

/** Throws while drawing, so the error boundary shows its panel (the "Trigger a test crash" button). */
function TestCrash(): never {
  throw new Error('Test crash from Admin > Diagnostics');
}

export default function Diagnostics() {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [runs, setRuns] = useState<Row[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [crash, setCrash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const load = async () => {
    try {
      const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
      const [e, r] = await Promise.all([backend().listClientErrors?.(since) ?? [], backend().listReportRuns?.() ?? []]);
      setRows(e); setRuns(r);
    } catch (e) { toast.show(errText(e), 'err'); } finally { setLoaded(true); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const asReport: ClientErrorRow[] = rows.map(r => ({ occurred_at: r.occurred_at, kind: r.kind, message: r.message, route: r.route, user_email: who(r), app_version: r.app_version }));
  const problems = groupErrors(asReport);
  const keyOf = (p: Problem) => p.kind + '|' + p.message;
  const occurrences = (p: Problem) => rows.filter(r => r.kind === p.kind && problemKey(r.message) === p.message);

  const sendTest = async () => {
    setBusy(true);
    try { const r = await backend().sendTestReport!(); toast.show(r.status === 'sent' ? `Test report sent. ${r.reason ?? ''}`.trim() : `Not sent: ${r.reason ?? r.status}`, r.status === 'sent' ? 'ok' : 'err'); await load(); }
    catch (e) { toast.show(errText(e), 'err'); } finally { setBusy(false); }
  };

  return (
    <Page title="Diagnostics"
      actions={<><button onClick={sendTest} disabled={busy}>Send a test report</button>
        <button className="danger" onClick={() => setCrash(true)}>Trigger a test crash</button></>}
      howTo={<ol>
        <li>Problems are browser errors from the last {DAYS} days, grouped the same way as the daily error report email. The most frequent are at the top.</li>
        <li><b>page crashed</b> means the person saw a "Something went wrong" panel instead of the screen. <b>uncaught error, page kept working</b> means the screen carried on.</li>
        <li>Tap <b>Show details</b> to see each time it happened: when, who, which screen, which version of the app, and the full stack.</li>
        <li>The daily error report is emailed at 7:00 am Brisbane time to every active system admin (SYS.ADM) login with an email address. No email is sent when there were no errors.</li>
        <li><b>Send a test report</b> emails the last 24 hours now, with "[Test]" in the subject. At most once an hour.</li>
        <li><b>Trigger a test crash</b> makes this screen crash on purpose, so you can check the "Something went wrong" panel and see the crash appear here.</li>
        <li>Full stacks are also in the Supabase Edge Function logs under [client-error].</li>
      </ol>}>
      {crash && <TestCrash />}
      <h2>Problems in the last {DAYS} days</h2>
      {loaded && !problems.length && <p className="muted">No errors in the last {DAYS} days.</p>}
      {problems.map(p => {
        const k = keyOf(p); const colour = p.kind === 'crash' ? '#EC1B2D' : '#B45309';
        return (
          <div key={k} className="problem" style={{ borderLeft: `3px solid ${colour}`, padding: '4px 0 4px 12px', margin: '0 0 16px' }}>
            <p><b>{p.message}</b></p>
            <p style={{ color: colour, textTransform: 'uppercase', fontSize: 12, letterSpacing: '0.04em' }}>{KIND_LABEL[p.kind]}</p>
            <p className="muted">{p.count}× · last seen {fmtBrisbane(p.lastSeen)}<br />Page(s): {p.routes.join(', ') || 'unknown'}<br />Affected: {p.affected.join(', ') || 'not signed in'}</p>
            <button className="small" onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k}>{open === k ? 'Hide details' : 'Show details'}</button>
            {open === k && <div className="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Screen</th><th>Version</th><th>Stack</th></tr></thead><tbody>
              {occurrences(p).map(r => <tr key={r.id}>
                <td>{fmtBrisbane(r.occurred_at)}</td><td>{who(r) ?? 'not signed in'}</td><td>{r.route ?? 'unknown'}</td><td>{r.app_version ?? ''}</td>
                <td><pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, margin: 0 }}>{[r.stack, r.component_stack].filter(Boolean).join('\n\nComponent stack:') || 'No stack'}</pre></td>
              </tr>)}
            </tbody></table></div>}
          </div>);
      })}
      <h2>Daily report runs</h2>
      {loaded && !runs.length && <p className="muted">No reports have run yet.</p>}
      {!!runs.length && <div className="table-wrap"><table><thead><tr><th>Started</th><th>Kind</th><th>Result</th><th>Reports</th><th>Problems</th><th>Sent to</th><th>Error</th></tr></thead><tbody>
        {runs.map(r => <tr key={r.id}>
          <td>{fmtBrisbane(r.started_at)}</td><td>{r.kind}</td><td>{String(r.status).replace('_', ' ')}</td>
          <td>{r.reports ?? ''}</td><td>{r.problems ?? ''}</td><td>{r.recipients ?? ''}</td><td>{r.error ?? ''}</td>
        </tr>)}
      </tbody></table></div>}
      {toast.node}
    </Page>
  );
}
