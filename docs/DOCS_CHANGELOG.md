# Docs changelog

## 2026-12-03 (commits 1298b62..53b2a74)
- `docs/sms-sign-in.md`: "How it works" step 3 now says a code goes only to the mobile on an active login; a crew phone number on its own no longer qualifies. Why: 822acb0 added `supabase/migrations/20261203130000_user_rules_match_finance.sql` (part B).
- `docs/sms-sign-in.md`: added the Before User Created and Customize Access Token (JWT) Claims hooks to "Settings". Why: 6859368 and 05a2ac0 added `supabase/migrations/20261203090000_sign_in_known_users_only.sql` and `supabase/migrations/20261203110000_sign_in_active_check.sql`, which say each hook must be switched on in the dashboard.
- `docs/sms-sign-in.md`: the "This number is not set up" support line now points to Admin > Logins and roles only, and says only SYS.ADM can change Admin > Work phones. Why: 822acb0 changed the `work_phones` policies in `supabase/migrations/20261203130000_user_rules_match_finance.sql` (part C) and added `WRITE_FEATURE` in `web/src/lib/permissions.ts`.
