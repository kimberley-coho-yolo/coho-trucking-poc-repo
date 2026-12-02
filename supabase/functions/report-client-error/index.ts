// Receives a browser error from Coho Drive and stores it in public.client_errors (Kimberley, 2 Dec 2026).
// verify_jwt is off so errors from before sign-in are captured too. Who it was comes only from a valid
// sign-in token (auth.getUser), never from the request body. People who are not signed in are stored as a
// hashed IP address. Limit: 30 reports per 10 minutes per login (or per IP hash when not signed in).
// Each report is also logged as one line tagged [client-error], so it shows in the Edge Function logs.
// SUPABASE_URL and SUPABASE_SECRET_KEYS are provided to Edge Functions automatically.
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (k: string) => Deno.env.get(k) ?? '';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 10 * 60_000;

function secretKey(): string {
  try { return JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}')['default'] ?? ''; } catch { return ''; }
}

/** Same rule as public.norm_phone(): digits only, 04xx xxx xxx becomes 614xx xxx xxx. */
function normPhone(p?: string | null): string | null {
  const d = (p ?? '').replace(/\D/g, '');
  if (!d) return null;
  return /^0\d{9}$/.test(d) ? '61' + d.slice(1) : d;
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

type Body = { kind: 'crash' | 'uncaught'; message: string; stack: string | null; component_stack: string | null; route: string | null; url: string | null; app_version: string | null };

/** Checks the body. Returns null when anything is missing, the wrong type or too long. */
function validate(b: any): Body | null {
  if (!b || typeof b !== 'object') return null;
  if (b.kind !== 'crash' && b.kind !== 'uncaught') return null;
  if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 1000) return null;
  const opt = (v: unknown, max: number): string | null | undefined =>
    v === undefined || v === null ? null : typeof v === 'string' && v.length <= max ? v : undefined;
  const stack = opt(b.stack, 10000), component_stack = opt(b.component_stack, 10000), route = opt(b.route, 500),
    url = opt(b.url, 2000), app_version = opt(b.app_version, 40);
  if ([stack, component_stack, route, url, app_version].some(v => v === undefined)) return null;
  return { kind: b.kind, message: b.message, stack: stack!, component_stack: component_stack!, route: route!, url: url!, app_version: app_version! };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ error: 'Invalid report' }, 400); }
  const body = validate(raw);
  if (!body) return json({ error: 'Invalid report' }, 400);

  try {
    const key = secretKey();
    const db = createClient(env('SUPABASE_URL'), key, { auth: { persistSession: false } });

    // who it was: only from a valid sign-in token
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    let authUid: string | null = null, email: string | null = null, phone: string | null = null, loginId: string | null = null;
    if (token) {
      const { data } = await db.auth.getUser(token);   // the anon key or an expired token gives no user
      const u = data?.user;
      if (u) {
        authUid = u.id; email = u.email ?? null; phone = u.phone ?? null;
        const { data: logins } = await db.from('app_logins').select('id, email, phone, person_id').or('active.is.null,active.eq.true');
        const p = normPhone(phone);
        const match = (logins ?? []).filter(l => (email && l.email && l.email.toLowerCase() === email.toLowerCase()) || (p && normPhone(l.phone) === p))
          .sort((a, b) => (a.person_id ? 1 : 0) - (b.person_id ? 1 : 0))[0];
        loginId = match?.id ?? null;
      }
    }
    // not matched to a login: identify by a hashed IP address (never stored in plain text)
    let ipHash: string | null = null;
    if (!loginId) {
      const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('cf-connecting-ip') || 'unknown';
      ipHash = await sha256(`coho-drive|${key}|${ip}`);
    }

    // rate limit
    const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
    let q = db.from('client_errors').select('id', { count: 'exact', head: true }).gte('occurred_at', since);
    q = loginId ? q.eq('login_id', loginId) : q.eq('ip_hash', ipHash!);
    const { count } = await q;
    if ((count ?? 0) >= RATE_LIMIT) return json({ error: 'Too many reports' }, 429);

    const userAgent = (req.headers.get('user-agent') ?? '').slice(0, 500) || null;
    const { error } = await db.from('client_errors').insert({
      kind: body.kind, message: body.message, stack: body.stack, component_stack: body.component_stack,
      route: body.route, url: body.url, app_version: body.app_version, user_agent: userAgent,
      login_id: loginId, user_email: email, user_phone: phone, auth_uid: authUid, ip_hash: ipHash,
    });
    if (error) { console.error('[client-error] not stored:', error.message); return json({ error: 'Not stored' }, 500); }
    console.log(`[client-error] ${body.kind} ${body.route ?? '?'} ${body.app_version ?? '?'} ${email ?? phone ?? 'not signed in'}: ${body.message.split('\n')[0].slice(0, 300)}`);
    return json({ ok: true });
  } catch (e) {
    console.error('[client-error] failed:', e instanceof Error ? e.message : String(e));
    return json({ error: 'Not stored' }, 500);
  }
});
