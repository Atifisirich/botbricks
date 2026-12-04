# BotBricks – Handoff

Everything a new person or a new Claude account needs to continue this project. **No secrets are in this file.** Keys live in Vercel / Supabase / Sarvam, and the ones that were pasted into chat must be rotated (see section 9).

## 1. What this is
A multi-tenant SaaS where businesses build no-code AI voice agents (India, INR, GST, DPDP). Calling Agents are fully built. WhatsApp, Google Business Profile and AI Workflows are "Coming soon" tiles with the architecture ready.
Owner: school principal and COO of Sloka Group (3 CBSE branches: Manneguda, Tukkuguda, Vikarabad) and founder of Eduvisory.

## 2. Where everything is
| Thing | Where |
|---|---|
| Code | GitHub `Atifisirich/botbricks`, branch `claude/funny-cannon-q7u6u3` (this is the default and production branch) |
| Hosting | Vercel project `botbricks` (id `prj_eGusZybalsulpu1oiP3KBjdEmTFw`, team `atif60002-9526s-projects`), root directory `apps/web`, live at `botbricks.vercel.app`. Every push to the branch deploys. |
| Database + auth | Supabase project `sloka-academics` (ref `hjzispyoyrcognyharjo`, ap-south-1), **shared with the teacher-profiles app**. BotBricks lives only in schema `botbricks`. Never touch `public` (teacher tables). Free tier: do not create more projects. |
| Voice (live) | Sarvam Samvaad managed agent: app `botbricks-2838837e-2fca`, version 5, Vobiz connection, number +918064260890 |
| Voice (later) | Own pipeline (Sarvam STT/LLM/TTS + VAD + G.711 µ-law) in `apps/voice-server`, waits for Vobiz |
| Payments | Razorpay code is built, no keys yet |

## 3. Repo map
`apps/web` (Next.js 15 app, API routes, cron endpoints), `apps/worker` (loop for long-running hosts), `apps/voice-server` (own pipeline, needs a long-lived WebSocket host, not Vercel), `packages/{core,config,channels,db,billing,dashboards,jobs,voice-engine}`, `supabase/migrations` (0001 to 0021+), `supabase/deploy/botbricks_schema.sql` (generated), `scripts/` (db-reset, schema build, seed, test call), `README.md`, `DEPLOYMENT.md`, `DECISIONS.md` (all design decisions, numbered), `.env.example`.

## 4. How the database works (important)
- Migrations are written unqualified and wrapped into schema `botbricks` by `bash scripts/build-botbricks-schema.sh`. RLS policies use `current_schema()`, so they can never touch `public`.
- Applied so far to Supabase (as named migrations): `botbricks_schema_v1` (0001-0003), `v2_webhooks_invites` (0004, 0020), `v3_interest` (0005), `v4_security_hardening` (0021), `v5_branch_scope` (0022). Starter catalogue is loaded (4 products, 4 packs, 9 categories, 25 templates).
- **Any new migration must be applied to Supabase by hand** (copy it with `set search_path = botbricks, public;` on top) and the generated deploy file regenerated.
- The app talks to Postgres directly with `pg` (service role), so every query must filter by `tenant_id`. The app sets `search_path` from the env var `BOTBRICKS_DB_SCHEMA=botbricks`.
- On Windows without Postgres: the portable binaries from npm `@embedded-postgres/windows-x64@16.16.0-beta.19` work (`initdb`, `pg_ctl start`); `scripts/db-reset.sh` needs a `psql` on PATH. `apps/web` tests also need `bash scripts/db-reset.sh botbricks_agents_test` first.
- Local tests use plain Postgres 16 with a shim: `service postgresql start; export PGPASSWORD=postgres; bash scripts/db-reset.sh <dbname>`; each feature suite uses its own database name.

## 5. Environment variables
Already set in Vercel: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `BOTBRICKS_DB_SCHEMA`, `VOICE_PROVIDER=sarvam`, `SARVAM_ORG_ID`, `SARVAM_WORKSPACE_ID`, `SARVAM_APP_ID`, `SARVAM_APP_VERSION`, `SARVAM_CONNECTION_ID`, `SARVAM_AGENT_NUMBER`, `SARVAM_API_KEY` (sensitive), `WEBHOOK_SIGNING_SECRET` (sensitive), `CRON_SECRET` (sensitive).
**Still missing (blocks login):** `DATABASE_URL`, `APP_BASE_URL`, `PLATFORM_ADMIN_EMAILS`. Optional: `RESEND_API_KEY` or SMTP vars for email, `SUPABASE_SERVICE_ROLE_KEY` for recording storage, Razorpay keys. Full list in `.env.example`.

## 6. Do these first (owner actions)
1. Supabase → `sloka-academics` → Project Settings → Database → Connection string → **Transaction pooler**. Reset the password if needed (this breaks other apps using the old one).
2. Vercel → botbricks → Settings → Environment Variables: add `DATABASE_URL` (Sensitive), `APP_BASE_URL=https://botbricks.vercel.app`, `PLATFORM_ADMIN_EMAILS=<owner email>`. Redeploy.
3. Open the live site, sign up with that email (becomes super admin). Check email confirmation works.
4. Admin → Settings → Billing: seller business name, GSTIN, address, state.
5. Run the demo school if wanted: `CONFIRM_SEED_DEMO=1 BOTBRICKS_DB_SCHEMA=botbricks DATABASE_URL=... pnpm seed:demo`.
6. Vercel Hobby cron allows only once a day, and a more frequent schedule makes EVERY deploy fail. `vercel.json` now runs the tick once a day at 03:30 UTC (9:00 IST) and daily jobs at 02:30 UTC. For campaigns to dial during the day, call `/api/cron/tick` every 1-5 minutes from an external scheduler (e.g. cron-job.org) with header `Authorization: Bearer <CRON_SECRET>`, or upgrade to Pro and set the tick back to `*/5 * * * *`. On-demand calls still dial immediately (they run one tick inline).

## 7. What is done (all tested locally; web 136 tests, db 35, billing 54, dashboards 172, jobs 18, core 20, channels 17, voice-server 27)
Agent builder + 25 templates, contacts/CSV import, campaigns and dispatcher (9am-9pm IST window, DNC, retries, fair concurrency), results/exports, dashboards (drag-and-drop, AI builder, ask-your-data, sharing), billing (packs, wallet, GST invoices), login/signup/team invites/branches, super-admin console with audited impersonation, webhooks in/out, public REST API with keys, cron jobs, app shell, demo seed, privacy/data export, security review fixes.
Real Sarvam test call to +916305655342 worked.

## 8. What is left
**Queued work (do one at a time, agents are expensive on usage):**
- ~~Branch-level access + knowledge base~~ DONE.
- ~~Remaining branch gaps~~ DONE (DECISIONS 40-44): API keys can be limited to branches and every `/api/v1` route honours them; DNC entries record a branch (visibility only, blocking stays tenant-wide); scheduled reports only go to people who can see the dashboard, one PDF per branch set; branch picker in the campaign wizard and on-demand call. Wallet stays tenant-wide by decision.
- ~~PDF fonts, scheduled-report screen, ₹ formatter~~ DONE (DECISIONS 45-46): `@botbricks/pdf-text` (Noto Sans; Hindi/Telugu shaped and drawn as outlines), "Email this dashboard" section on each dashboard page, `formatInr` in `@botbricks/core` (₹12,34,567.89).
- Own pipeline readiness: make `VOICE_PROVIDER=vobiz` selectable, transfer-to-human, voicemail detection, deploy config (needs Vobiz docs; docs.vobiz.ai was unreachable from the sandbox, so every Vobiz detail is marked TODO(verify-against-docs)).
**Decided but not built:**
- **Voice choice per agent:** today all customers share one Sarvam agent, so the voice is fixed (Simran). Plan: create several Sarvam agent copies (female/male x English/Hindi/Telugu), store a voice → Sarvam app id/version table in BotBricks, show it in the builder. Own pipeline later makes voice a plain per-agent setting.
- **Google sign-in:** add a "Continue with Google" button (only visible when enabled). Setup: Google Cloud OAuth client (Web), redirect URI `https://hjzispyoyrcognyharjo.supabase.co/auth/v1/callback`; paste client id/secret in Supabase → Authentication → Providers → Google; add `https://botbricks.vercel.app/**` to Supabase redirect URLs (add, don't replace: the teacher app uses the same list).
**Known gaps:** Supabase signup/email-link/login flows only tested with a mock; impersonation audits writes only (reads of PII not tagged); webhook DNS-rebinding window accepted; inbound-call payload field names for Sarvam are guesses; a purge button for tenant deletion requests doesn't exist (`purgeTenantData()` has no UI); legal pages are placeholders needing lawyer review; Razorpay and Vobiz untested live; one voice-server test is flaky under heavy parallel load (passes alone).

## 9. Gotchas and rules learned
- **Sarvam rejects any agent variable the app doesn't declare** (422). Only the 11 declared variables are sent; contact values are merged into the greeting/instructions text.
- Sarvam outbound auth: header `X-API-Key` with a **Samvaad workspace key** (`sk_samvaad_…`). A key from the Sarvam API platform (`sk_…`) is rejected as "Invalid API key format". In the sandbox the proxy injects the stored credential, so use `SARVAM_API_KEY=proxy-injected` and the secure credential form.
- One-call test: `set -a; . ./.env; set +a; NODE_USE_ENV_PROXY=1 SARVAM_API_KEY=proxy-injected TEST_TO=+91XXXXXXXXXX npx tsx scripts/test-sarvam-call.mts`.
- Node fetch in the sandbox needs `NODE_USE_ENV_PROXY=1`. `docs.sarvam.ai`, `api.sarvam.ai`, `docs.vobiz.ai` are blocked from the sandbox.
- Never touch the teacher tables in `public`. Never put secrets in the repo (repo is public). **Rotate the Sarvam keys that were pasted in chat** (`sk_g3m…` and `sk_samvaad_…`) after testing, then update `SARVAM_API_KEY` in Vercel.
- Parallel sub-agents use git worktrees and conflict in `apps/web/package.json`, `vitest.config.ts`, `pnpm-lock.yaml`, `.env.example`, `DECISIONS.md`, the generated schema file: resolve by union-merging, `git checkout --ours pnpm-lock.yaml` then `pnpm install --no-frozen-lockfile`, and regenerate the schema file.
- Money is integer paise; GST 18% shown separately; calls only 9:00-21:00 IST; wallet floor ₹5.
- Commit messages in this project end with the `Co-Authored-By` and `Claude-Session` lines the session provides.

## 10. To continue in another Claude account
Give it this file and the repo link, then say: "Read HANDOFF.md, README.md and DECISIONS.md, then do section 8 one item at a time, merge and push after each." It will also need access to the GitHub repo, the Vercel project and the Supabase project, plus a fresh Samvaad key via its secure credential form.
