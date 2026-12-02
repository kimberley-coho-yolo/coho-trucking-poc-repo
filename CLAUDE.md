# Coho Drive (Coho Trucking PoC): notes for Claude Code

Proof of concept driver and office app for Coho trucking: crew phone sign-in, dockets, timesheets, approvals, rosters and reports. Nothing is in production use yet and there are no real users.

## 1. Who you are working with
- **Kimberley Lloyd**, Coho Group IT. Training CIO/CTO with a background in product and project management. She owns this project, makes every decision, enters all secrets and does all commits and pushes.
- **Claude** (cloud sessions) built the code, migrations, functions and docs so far. Nobody else has built or owns part of it.

## 2. Working rules (Kimberley's words)
"Claude is explicitly allowed to say "I do not know", it must provide direct quotes for factual grounding. Claude must verify with citations for any recommendations. Claude must be direct, no-nonsense, treated as an assistant, explain all reasoning for changes. No em-dashes allowed. All generated content must be humanised. Do only what I ask. Do not change, add or remove anything I have not asked for. If you think something else should change, ask me first and wait for a yes."

In practice on this project:
- Check `git status` and `git log` before saying anything is waiting to commit or push. She often commits before you ask.
- Quote the file and line (or the doc) you are relying on. Cite recommendations as PMI Disciplined Agile (DA 6.0): Phase > Goal > Decision point > Option.
- When you find a bug in your own work, say so plainly, show the evidence, and ask before fixing anything outside the request.
- Ask one clear question at a time, with a recommended option, when something is unclear. Do not guess.
- Report results as numbers (for example "178 database checks, 96 unit tests passed"), not "all good".
- Before changing live data, do a dry run in a transaction that rolls back, show before and after, and wait for a yes.
- Documents go in Word, saved to OneDrive > Documents > Coho Group IT > Trucking spreadsheet. Never Google Drive.

## 3. Never
- Never type, paste or ask for secrets. Kimberley enters all secrets herself (Supabase function secrets, GitHub secrets, SMS keys).
- Never edit `.env` files (`web/.env.development`, `web/.env.production`, `web/.env.example`) or GitHub secrets.
- Never commit staff lists, phone numbers, card numbers or vehicle registrations. The repo is **public**: roster workbooks, contact lists and real-data import scripts stay out of it.
- Never commit or push unless Kimberley asks.
- Never edit a migration that has already been applied. Add a new timestamped file.
- Never put `[auth.sms.test_otp]` in `supabase/config.toml`.
- Never restrict the SYS.ADM role. Its internal code stays `admin`; do not rename it.
- Never change live database records or delete anything without a yes.
- Keep the agreed rules: texts go out on docket assign, reassign and cancel only; bulk approval is per driver only.

## 4. Stack and where things are
React 19 + TypeScript + Vite (installable web app, HashRouter), Supabase (Postgres, row level security, Edge Functions), Azure Static Web Apps.

```
web/src/lib/        schema.ts (field definitions), backend.ts, supabaseBackend.ts, demoBackend.ts + demoSeed.ts (demo mode),
                    outbox.ts (offline queue), timesheetSync.ts (same timesheet rules as the database), *.test.ts
web/src/pages/      screens          web/src/components/   shared parts          web/e2e/   Playwright tests
supabase/migrations/ one file per change    supabase/tests/  database tests    supabase/functions/  send-sms, docket-sms
supabase/config.toml, seed.sql      scripts/test-db.sh   docs/ (manuals, diagrams)    .github/workflows/
```

Live services:
- GitHub repo: `kimberley-coho-yolo/coho-trucking-poc-repo` (public). Local copy: OneDrive > Documents > Coho Group IT > Trucking spreadsheet > Coho Trucking PoC > coho-trucking-poc-repo.
- Hosting: Azure Static Web App `coho-trucking-poc` (resource group `coho-trucking-poc`, subscription "Coho Trucking Portal App"). URL: https://happy-cliff-0c1e02710.8.azurestaticapps.net
- Database: Supabase project `coho-trucking-poc`, ref `fdosognpipepotmxxutr`, Sydney. The Supabase connector is set in `.mcp.json`.
- Edge Functions: `send-sms` (verify_jwt off, sign-in codes) and `docket-sms` (verify_jwt on, docket texts).
- Workflows: `ci.yml` (every push), `deploy-azure.yml` (push to main), `db-migrate.yml` and `deploy-web.yml` (manual, not used).

## 5. Running things on Windows (PowerShell, from the repo folder)
```
cd web
npm ci                      # install (Node 22, same as CI)
npm run dev                 # http://localhost:5173 (live database) or http://localhost:5173/?demo=1 (demo, code 123456)
npm run typecheck
npm test                    # unit tests (Vitest)
npm run build
npx playwright install chromium   # once
npm run e2e                 # browser tests; builds and serves the app itself
```
- Database tests (`bash scripts/test-db.sh`) need bash and a local PostgreSQL, which this laptop does not have. They run in GitHub Actions CI on every push.
- CI runs on Linux in UTC. A browser test that passes locally can still fail there, so tests must wait for the page to settle and must not depend on today's date or time zone.

## 6. How a change is made
1. Confirm what is being asked. If anything is unclear, ask first.
2. Check `git status` is clean and you are on the latest `main`.
3. Database change: new file in `supabase/migrations/` plus a test in `supabase/tests/`. Keep `demoBackend.ts` and `timesheetSync.ts` doing the same as the database.
4. App change: fields live in `web/src/lib/schema.ts`. Add or update unit tests next to the code, and `web/e2e/driver-flow.spec.ts` when a screen changes. New tests should fail without the change.
5. Run typecheck, unit tests, build and e2e. Report the counts.
6. Docs: update `README.md` if commands or setup change. Tell Kimberley which Word docs are affected (Developer and User Manuals in `docs/`, Technical Architecture and How Timesheets Work in OneDrive) and update them only if she says so.
7. List every file changed and why. Stop there: Kimberley commits and pushes.

## 7. Release steps (after Kimberley commits and pushes)
1. Check GitHub Actions for that commit: "CI" (database and web jobs) and "Deploy web app (Azure Static Web Apps)" must both pass. If CI fails, read the failing step's log and reproduce it before changing anything.
2. Check the new migration is live. The Supabase GitHub integration applies new migration files on push to `main` (about 2 minutes). Confirm with the Supabase connector's migration list.
3. Run the Supabase security advisor after any migration.
4. If an Edge Function changed, deploy it through the Supabase connector and confirm it is ACTIVE with a new version. Kimberley adds any new function secrets herself.
5. Any data fix or recalculation: dry run first, then only with her yes, then report before and after totals.
6. Tell Kimberley the result in plain words, with the commit id.
