# Deployment checklist

Tick each item. Nothing here should be done against production without the owner's go-ahead.

## 1. Database (Supabase shared project)
- [ ] `pnpm install && bash scripts/build-botbricks-schema.sh`; review the diff of `supabase/deploy/botbricks_schema.sql`.
- [ ] Take a backup / confirm point-in-time recovery is on.
- [ ] Apply `botbricks_schema.sql` (first install) or only the new migration (upgrade). Confirm `select count(*) from pg_tables where schemaname='public'` is unchanged.
- [ ] `BOTBRICKS_DB_SCHEMA=botbricks DATABASE_URL=... CONFIRM_SEED_CATALOGUE=1 pnpm seed:catalogue`.
- [ ] Create the first platform admin: insert the user's id into `botbricks.platform_admins`.
- [ ] Do **not** run `seed:demo` in production unless you want a demo tenant (needs `CONFIRM_SEED_DEMO=1`; it only writes rows for "Sloka Demo School").

## 2. Vercel
- [ ] Project root `apps/web`, build `pnpm --filter @botbricks/web build`, Node 22.
- [ ] Production env: `DATABASE_URL` (pooled), `BOTBRICKS_DB_SCHEMA=botbricks`, `APP_BASE_URL`, `WEBHOOK_SIGNING_SECRET`, `CRON_SECRET`, `PII_ENCRYPTION_KEY`, Supabase keys, `LLM_*`, `VOICE_PROVIDER_DEFAULT`.
- [ ] Remove `DEMO_*` once real auth is on.
- [ ] Custom domain and HTTPS; `APP_BASE_URL` matches it exactly.

## 3. Payments
- [ ] Live Razorpay keys (`rzp_live_`), `RAZORPAY_ALLOW_TEST` unset.
- [ ] Webhook `https://<domain>/api/webhooks/razorpay` with the events for payment captured/failed; secret in `RAZORPAY_WEBHOOK_SECRET`.
- [ ] Super admin: fill `/admin/settings/billing` (legal name, address, GSTIN, state code, support email). Issue a test invoice and check the PDF.

## 4. Voice
- [ ] Start on `VOICE_PROVIDER_DEFAULT=mock`; switch to `sarvam` only after the test call succeeds.
- [ ] Sarvam: app instructions pasted, variables declared (see README "undeclared variable"), `SARVAM_*` set, `scripts/test-sarvam-call.mts` passes.
- [ ] Global concurrency set in `provider_configs`.

## 5. Cron
- [ ] Per-minute campaign dispatch (external scheduler; Vercel Hobby is daily only).
- [ ] Daily: subscription expiry/renewal reminders, low-balance alerts, retention enforcement.
- [ ] All calls carry `Authorization: Bearer $CRON_SECRET`; verify an unauthenticated call is rejected.

## 6. Compliance
- [ ] Legal review of `/legal/privacy`, `/legal/terms`, `/legal/consent`; remove the draft banner (`LEGAL_REVIEW_NOTE`) once approved.
- [ ] Add the grievance officer details to the privacy policy.
- [ ] Confirm opening lines still include the AI and recording disclosure.
- [ ] Document who runs deletion purges (`purgeTenantData`, super admin only) and how recording files in storage are removed.

## 7. Before go-live
- [ ] `pnpm test`, `pnpm db:test`, `pnpm typecheck`, `pnpm --filter @botbricks/web build` all green.
- [ ] `pnpm e2e` on a staging database.
- [ ] One real end-to-end: sign up, top up wallet, create agent, test call, small campaign, invoice downloaded.
- [ ] Monitoring: Sentry DSN (when wired), Vercel logs, alert on webhook failures.
