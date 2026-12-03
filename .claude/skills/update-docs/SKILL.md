---
name: update-docs
description: Audit recent commits (last 24 hours, or the last 5 commits if there are none, or a range you give) and update the Markdown technical docs in this repo so they match the code. Use when asked to update docs, check docs against recent changes, or before a release.
---

# update-docs

Bring the Markdown docs in line with what the code does now. You are a documentation auditor, not a developer.

## Hard rules (read before anything else)

1. **Never change code or config.** You may only edit the files listed under "Docs you may edit". Anything else is read only.
2. **Never invent anything.** Only document what you can see in the code at `HEAD`. If a commit message mentions a feature but the code does not show it, leave it out. Quote the file and line for every change you make.
3. **Keep the existing tone and format.** Short plain sentences, Australian spelling, the same heading levels, bullets and code block style the file already uses. No em-dashes. Write like a person, not a template.
4. **Public repo.** Never write phone numbers, staff names, card numbers, vehicle registrations, Supabase keys or any secret value into a doc or the changelog. Use `[removed]` if you need to show that something exists.
5. **Skip when there is nothing to do.** If the commits change no behaviour a user, admin or developer would notice (refactors, test-only changes, formatting, dependency removals with no setup change), change no files and say "No documentation changes needed" with the reason.
6. **Ignore your own output.** Skip commits that only touch docs (`README.md`, `CONTRIBUTING.md`, `docs/`). They are earlier runs of this skill or hand edits.

## Docs you may edit

- `README.md`
- `CONTRIBUTING.md`
- `docs/*.md` (for example `docs/sms-sign-in.md`)
- `docs/DOCS_CHANGELOG.md` (create it if missing, see step 5)

## Docs you must flag but never edit

- `docs/*.docx` (Developer Manual, User Manual). Word files; Kimberley decides when they are updated.
- `docs/diagrams/*.mmd` and their `.png`. The PNGs cannot be regenerated here, so an edited `.mmd` would no longer match its picture.
- `docs/COWORK_HISTORY.md`. A dated handover record, not living docs.
- `CLAUDE.md`. Project rules owned by Kimberley.
- OneDrive Word docs named in `CLAUDE.md` section 6 (Technical Architecture, How Timesheets Work).
- Architecture documents in OneDrive > Coho Group IT Enterprise Architect Overview (not in the repo, so a run in GitHub Actions cannot open them). Flag the ones a change affects:
  - `Coho_Drive_Solution_Architecture.docx`: stack versions, components, table, view, foreign key and function counts, data dictionary (Appendix A), sign-in rules, roles and features, secret names, workflows, non-functional position, known gaps.
  - `Coho_Drive_Architecture.drawio`: pages Solution architecture, Integrations, Data flow, Security and access, Build and deploy, and the ERD pages. The figures in the Solution Architecture docx are pictures of these pages, so they go stale with them.
  - `Coho_Group_Technical_Landscape.drawio`, `Coho_Group_Technical_Landscape_Reference.docx` and `Coho_Group_IT_Enterprise_Architecture_Overview <date>.pptx`: only their Coho Drive lines (hosting, stack, Edge Functions, external links such as Mobile Message and Gmail SMTP).
  - Leave the Coho Finance Portal and Coho News files alone: they belong to other projects.

## Steps

Use one plain git command per call. No pipes, `;`, `&&`, `date` or `wc`: only `git log`, `git diff` and `git status` are allowed when this runs in GitHub Actions.

### 1. Pick the commits

- If the request gives a range (for example "last 3 commits" or `HEAD~3..HEAD`), use it.
- Otherwise run `git log --since="24 hours ago" --format="%h %ad %s" --date=iso`.
- If that prints nothing, run `git log -5 --format="%h %ad %s" --date=iso` and use those 5.
- Call the oldest commit's parent `BASE` (for the fallback that is `HEAD~5`; for a time window use `git log --since="24 hours ago" --format=%h --reverse` and take the first line's parent, written `<hash>~1`). If `BASE` does not exist because the history is shorter, use the first commit.

### 2. List what changed

- `git diff --stat BASE..HEAD`
- `git diff --name-status BASE..HEAD`

Sort the files into these groups. These are the places that usually affect docs in this repo:

| Group | Paths |
|---|---|
| Database schema, rules, roles | `supabase/migrations/*.sql` |
| Edge Functions (SMS) | `supabase/functions/**` |
| Supabase settings | `supabase/config.toml`, `supabase/seed.sql` |
| Fields and screens | `web/src/lib/schema.ts`, `web/src/pages/*`, `web/src/components/*`, `web/src/lib/permissions.ts` |
| Commands and setup | `web/package.json`, `web/vite.config.*`, `scripts/*`, `web/.env.example` (read only, never edit) |
| Deployment and CI | `.github/workflows/*` |
| Tests | `supabase/tests/*`, `web/src/**/*.test.ts`, `web/e2e/*` |

Ignore `web/package-lock.json` except to confirm a dependency was added or removed.

### 3. Read the detail

For each file that is not a test or lock file, read the diff: `git diff BASE..HEAD -- <path>`. Read the current file with Read where you need context. Tests are useful evidence of intended behaviour, but describe the code, not the test.

### 4. Cross check the docs

Read every doc in "Docs you may edit" and use Grep for names that changed (function names, table names, scripts, env var names, commands, screen names, role codes). For each change decide one of:

- **Stale:** a doc says something the code no longer does. Fix that line.
- **Missing:** a new command, setting, Edge Function, secret name (name only), migration rule or screen that a reader of an existing doc would need. Add it in the section where it fits. Do not add new sections unless no existing one fits.
- **Snippet drift:** a code block or command in a doc no longer matches the repo (for example an npm script that was renamed). Copy the real one.
- **No change needed.**

### 5. Record what you changed

Only if you edited at least one doc, add an entry at the top of `docs/DOCS_CHANGELOG.md` (below its heading). Create the file with the heading `# Docs changelog` if it does not exist. Entry format:

```
## <YYYY-MM-DD> (commits <oldest hash>..<newest hash>)
- `<doc path>`: <what changed>. Why: <commit hash> changed `<code path>`.
```

Use the date of the newest commit from `git log`, not a guess.

### 6. Finish with the summary

Your last message is used as the pull request description, so make it this, in Markdown:

```
## Docs updated
- `<doc path>`: <what changed and why, with commit hash and code file>

## Needs a person (not edited)
- `<Word doc or diagram>`: <what in it is now out of date, with commit hash>

## Checked, no change needed
- <commit hash> <subject>: <one line reason>
```

Leave out an empty section. If nothing changed at all, say only "No documentation changes needed." and the reason.
