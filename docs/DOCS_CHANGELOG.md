# Docs changelog

## 2026-12-03 (commits 822acb0..f27593e)
- `docs/sms-sign-in.md`: a text code now needs the mobile on an active login, not just a work phone. Added that only SYS.ADM can change work phones. Why: 822acb0 changed `supabase/migrations/20261203130000_user_rules_match_finance.sql`.
- `README.md`: brand colours are only in `styles.css` now, the app name stays in `brand.ts`. Why: 2883d5c changed `web/src/brand.ts`.
