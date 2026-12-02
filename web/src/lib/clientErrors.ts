// Catches browser errors and reports them for Admin > Diagnostics and the daily error report (Kimberley, 2 Dec 2026).
//  - crash: a screen threw while drawing; the error boundary showed "Something went wrong" (components/ErrorBoundary.tsx)
//  - uncaught: a window "error" or "unhandledrejection"; the page kept working
// Rules: the same problem on the same screen at most once a minute, at most 20 reports per page load,
// and reporting never throws or blocks the page.
// No signal (Kimberley chose this on 2 Dec 2026): reports wait in their own small queue on the phone, at most 20,
// oldest dropped first, and are sent when signal is back. They never go through the docket and timesheet outbox.
import type { ClientErrorReport } from './backend';
import { normaliseRoute, problemKey } from './errorReport';

declare const __APP_VERSION__: string | undefined;
/** Short commit id from GITHUB_SHA at build time (vite.config.ts), "dev" otherwise. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : 'dev';

export const QUEUE_KEY = 'coho-drive-error-queue';
export const MAX_QUEUE = 20;
export const MAX_PER_PAGE_LOAD = 20;
export const REPEAT_MS = 60_000;

/** The screen address after the # as a pattern, e.g. "#/docket/3f2a...?x=1" -> "/docket/:id". */
export function routePattern(hash: string): string {
  return normaliseRoute((hash || '').replace(/^#/, '') || '/');
}

const cut = (v: unknown, max: number): string | null => (v === undefined || v === null || v === '' ? null : String(v).slice(0, max));

/** Message and stack from anything that was thrown. */
export function describeError(err: unknown): { message: string; stack: string | null } {
  if (err instanceof Error) return { message: err.message ? `${err.name}: ${err.message}` : err.name, stack: err.stack ?? null };
  if (typeof err === 'string') return { message: err, stack: null };
  try { return { message: JSON.stringify(err) ?? String(err), stack: null }; } catch { return { message: String(err), stack: null }; }
}

export interface ReporterOptions {
  send: (r: ClientErrorReport) => Promise<void>;    // throws only when the report could not reach the server
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  isOnline?: () => boolean;
  now?: () => number;
  location?: () => { hash: string; href: string };
  version?: string;
}

export class ErrorReporter {
  private sentThisLoad = 0;
  private lastSeen = new Map<string, number>();
  private flushing: Promise<void> | null = null;
  private memoryQueue: ClientErrorReport[] = [];
  constructor(private o: ReporterOptions) {}

  private online() { try { return this.o.isOnline ? this.o.isOnline() : (typeof navigator === 'undefined' || navigator.onLine !== false); } catch { return true; } }
  private now() { return this.o.now ? this.o.now() : Date.now(); }

  /** Reports waiting for signal. */
  queued(): ClientErrorReport[] {
    if (!this.o.storage) return [...this.memoryQueue];
    try { const v = JSON.parse(this.o.storage.getItem(QUEUE_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
  }
  private saveQueue(q: ClientErrorReport[]) {
    const kept = q.slice(-MAX_QUEUE);   // oldest dropped first
    if (!this.o.storage) { this.memoryQueue = kept; return; }
    try { this.o.storage.setItem(QUEUE_KEY, JSON.stringify(kept)); } catch { /* storage full or blocked: drop */ }
  }
  private enqueue(r: ClientErrorReport) { this.saveQueue([...this.queued(), r]); }

  /** Builds and sends (or queues) one report. Never throws. Returns false when the repeat limits skipped it. */
  report(kind: ClientErrorReport['kind'], err: unknown, componentStack?: string | null): boolean {
    try {
      const { message, stack } = describeError(err);
      const loc = this.o.location ? this.o.location() : (typeof location !== 'undefined' ? { hash: location.hash, href: location.href } : { hash: '', href: '' });
      const route = routePattern(loc.hash);
      const key = `${kind}|${problemKey(message)}|${route}`;
      const t = this.now();
      if (t - (this.lastSeen.get(key) ?? -Infinity) < REPEAT_MS) return false;
      if (this.sentThisLoad >= MAX_PER_PAGE_LOAD) return false;
      this.lastSeen.set(key, t);
      this.sentThisLoad++;
      const r: ClientErrorReport = {
        kind, message: cut(message, 1000) || 'Unknown error', stack: cut(stack, 10000), component_stack: cut(componentStack, 10000),
        route: cut(route, 500), url: cut(loc.href, 2000), app_version: cut(this.o.version ?? APP_VERSION, 40),
      };
      if (!this.online()) { this.enqueue(r); return true; }
      void this.o.send(r).catch(() => this.enqueue(r));
      return true;
    } catch { return false; }
  }

  /** Sends the waiting reports, oldest first. Stops at the first one that cannot reach the server. Never throws. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      try {
        if (!this.online()) return;
        let q = this.queued();
        while (q.length) {
          try { await this.o.send(q[0]); } catch { break; }
          q = q.slice(1); this.saveQueue(q);
        }
      } catch { /* never throw */ } finally { this.flushing = null; }
    })();
    return this.flushing;
  }
}

let current: ErrorReporter | null = null;
/** The reporter the app installed (null in unit tests until installed). */
export const errorReporter = () => current;

/** Starts reporting: window error listeners, and sending waiting reports when signal is back. */
export function installErrorReporting(send: ReporterOptions['send']): ErrorReporter {
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { /* blocked: memory only */ }
  const r = new ErrorReporter({ send, storage });
  current = r;
  window.addEventListener('error', e => { r.report('uncaught', e.error ?? e.message); });
  window.addEventListener('unhandledrejection', e => { r.report('uncaught', e.reason); });
  window.addEventListener('online', () => { void r.flush(); });
  void r.flush();
  return r;
}
