# BotBricks – Handoff

Last updated 5 Dec 2026. This file has everything a new person or a new Claude account needs to carry on the project. **There are no secrets in this file.** Keys live in Vercel, Supabase and Sarvam. Rotate the keys that were pasted into chat (see section 10).

## 1. What this is
BotBricks is a multi-tenant SaaS for India (INR, GST, DPDP). Businesses use it to build no-code AI agents. It has four products:

| Product | State |
|---|---|
| **Calling Agents** (voice) | Built, live, launched. Real Sarvam test call worked. |
| **WhatsApp Agents** | Built and deployed, **switched off**. Waits for Meta setup. |
| **Google Business Profile agents** (review replies and posts) | Built and deployed, **switched off**. Waits for Google API access. |
| **AI Workflows** (trigger → conditions → steps) | Built, deployed and **switched on** (`WORKFLOWS_ENABLED=on`). Customers need the `workflows_starter` pack. |

The owner is a school principal and COO of Sloka Group (3 CBSE branches: Manneguda, Tukkuguda, Vikarabad) and the founder of Eduvisory.

## 2. Where everything is
| Thing | Where |
|---|---|
| Code | GitHub `Atifisirich/botbricks` (public repo). Branch `claude/funny-cannon-q7u6u3` is both the default and the production branch. |
| Hosting | Vercel project `botbricks` (id `prj_eGusZybalsulpu1oiP3KBjdEmTFw`, team `atif60002-9526s-projects`), root `apps/web`, live at https://botbricks.vercel.app. Every push to the branch deploys. Hobby plan. |
| Database + auth | Supabase project `sloka-academics` (ref `hjzispyoyrcognyharjo`, ap-south-1). It is **shared with the teacher-profiles app**. BotBricks lives only in schema `botbricks`; never touch `public`. Free tier, so do not create more projects. |
| Voice (live) | Sarvam Samvaad managed agent: app `botbricks-2838837e-2fca`, version 5, Vobiz connection, number +918064260890. |
| Voice (later) | Own pipeline (Sarvam STT/LLM/TTS + VAD + G.711 µ-law) in `apps/voice-server`. Needs a long-lived WebSocket host and Vobiz docs. |
| Payments | Razorpay code is built, but there are no keys yet. |

## 3. Repo map
- `apps/web`: Next.js 15 app, API routes and cron endpoints.
  - `/whatsapp`, `/workflows` and `/gbp/{reviews,posts}` are the new product screens.
  - `/settings/integrations` holds WhatsApp and Google settings.
  - The marketing home page is `Landing.tsx` plus `VoiceToData.tsx`.
- `apps/worker`: tick loop for long-running hosts.
- `apps/voice-server`: own voice pipeline.
- `packages/`:
  - `core`, `config`, `db`, `billing`, `dashboards`, `jobs`, `voice-engine`, `pdf-text`
  - `channels`: voice plus `whatsapp/` (Meta Cloud API, mock, rules, send)
  - `gbp`: Google adapter, OAuth, token crypto, AI drafting
  - `workflows`: zod definitions and runner
- `supabase/migrations`: 0001–0005, 0020–0022, 0030 (WhatsApp), 0031 (GBP), 0032 (Workflows).
- `supabase/deploy/botbricks_schema.sql`: generated, do not edit by hand.
- Docs: `README.md`, `DEPLOYMENT.md` (go-live checklist), `DECISIONS.md` (every design decision, numbered; GBP-1..10 and 47–55 are the newest), `.env.example` (every env var, with comments).

## 4. How the database works (important)
- Migrations are written without a schema name. `bash scripts/build-botbricks-schema.sh` wraps them into schema `botbricks`. RLS policies use `current_schema()`, so they can never touch `public`.
- These are applied to Supabase as named migrations:
  - `botbricks_schema_v1` (0001–0003)
  - `v2_webhooks_invites` (0004, 0020)
  - `v3_interest` (0005)
  - `v4_security_hardening` (0021)
  - `v5_branch_scope` (0022)
  - `v6_whatsapp` (0030)
  - `v7_gbp` (0031)
  - `v8_workflows` (0032)
  - `v9_fixes` (0033)
  - `v10_placeholder_packs` (0034)

  **Every migration is applied.**
- **Apply every new migration to Supabase by hand:** prefix it with `set local search_path = botbricks, public;` and apply it as a named migration. Then regenerate the deploy file with the schema script.
- The app talks to Postgres directly with `pg` (service role), so every query must filter by `tenant_id`. `BOTBRICKS_DB_SCHEMA=botbricks` sets the search_path.
- Running tests locally:
  - The unit tests run anywhere.
  - The DB tests (`*.db.test.ts`, plus the jobs/runtime/workflows/gbp-flow suites) need Postgres 16 and `psql`: `bash scripts/db-reset.sh <dbname>`, with each suite using its own DB name.
  - **Windows without psql:** `db-reset.sh` falls back to `scripts/psql-node.cjs`. Get a server with `npm i @embedded-postgres/windows-x64@16.16.0-beta.19` in a scratch folder, then `initdb -D <dir> -U postgres --pwfile=<file with "postgres"> -A scram-sha-256` and `pg_ctl -D <dir> -o "-p 5432" start`. Run tests with `PGPASSWORD=postgres`. The `apps/web` suites also need `bash scripts/db-reset.sh botbricks_agents_test` first.
  - **On 5 Dec 2026 every suite passed against real Postgres, about 670 tests** (web 170, dashboards 172, jobs 57, billing 62, gbp 41, channels 49, db 35, workflows 24, core 22, voice-server 27 and others).

## 5. Environment variables (Vercel, production)
**Set:**
- `DATABASE_URL`, `APP_BASE_URL=https://botbricks.vercel.app`, `PLATFORM_ADMIN_EMAILS`
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `BOTBRICKS_DB_SCHEMA`
- `VOICE_PROVIDER=sarvam`, `SARVAM_*` (org, workspace, app id, version, connection, number, API key)
- `WEBHOOK_SIGNING_SECRET`, `CRON_SECRET`
- `WORKFLOWS_ENABLED=on`, `WORKFLOWS_WHATSAPP=auto`

**Not set yet (each feature stays off or degrades safely until it is):**
| Purpose | Vars |
|---|---|
| WhatsApp | `WHATSAPP_ENABLED=on`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, optional `WHATSAPP_GRAPH_VERSION` (default v21.0), `WHATSAPP_BRAIN` |
| Google Business Profile | `GBP_ENABLED=on`, `GOOGLE_GBP_CLIENT_ID`, `GOOGLE_GBP_CLIENT_SECRET`, `GOOGLE_GBP_REDIRECT_URL`, `GBP_TOKEN_KEY` (32-byte key, AES-256-GCM) |
| AI text (WhatsApp brain, GBP drafts, AI dashboard builder) | `LLM_*` (see `.env.example`); without it they use the mock/deterministic path |
| Email | `SMTP_*` + `MAIL_FROM` (Resend SMTP works) |
| Recordings | `SUPABASE_SERVICE_ROLE_KEY` (+ `RECORDINGS_BUCKET`) |
| Payments | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Voices | `SARVAM_VOICES` (JSON list; each extra voice is a copy of the Sarvam app with another speaker, see `.env.example`); without it there is one voice, "Simran (female)" |
| Google sign-in | Live: `GOOGLE_SIGNIN=on`, Google provider on in Supabase, Google app in production |
| Other | `PII_ENCRYPTION_KEY` (see DEPLOYMENT.md) |

**How the gates work:** a product shows only when its row has `products.launched = true` **or** its `*_ENABLED=on` env flag is set, **and** the tenant has an unexpired entitlement for that product. Today only `calling` is launched.

## 6. What is DONE
**Platform (all four products share it):**
- Sign-up, login, team invites and branches with branch-level access, plus a super-admin console with audited impersonation.
- Wallet, packs, GST invoices and PDFs (Hindi/Telugu fonts); money in integer paise.
- Dashboards: drag-and-drop, AI builder, ask-your-data, sharing and scheduled email reports.
- Inbound and outbound webhooks, a public REST API with branch-scoped keys, cron jobs, data export, retention and DPDP pages.

**Calling Agents:**
- Agent builder with 25 templates and a knowledge base.
- Contacts and CSV import.
- Campaigns with a dispatcher: 9am–9pm IST window, DNC, retries, fair concurrency.
- Results and exports, plus on-demand calls.

**WhatsApp Agents (migration 0030):**
- Meta Cloud API sender with signed webhook (`/api/webhooks/whatsapp`; it returns 503 while off, which is expected).
- AI replies inside the 24-hour window.
- Template management and template campaigns.
- Per-agent WhatsApp toggle and settings under Integrations.
- Placeholder billing: ₹1 per conversation plus ₹1 per template message.

**Google Business Profile (migration 0031):**
- OAuth connect and listing mapping.
- Review sync, AI-drafted replies with approve/edit/publish, and optional auto-publish for 4–5★ reviews.
- Local posts.
- Billing per published reply or post (placeholder ₹2 per unit, `gbp_starter` pack placeholder ₹12,000/yr with 100 units).
- Q&A is not built, because Google shut that API down in Nov 2025.

**AI Workflows (migration 0032):**
- Builder with triggers: contact added, call completed, campaign completed, review, schedule, manual.
- Conditions and steps: call, WhatsApp, email, webhook, wait, tag.
- Dry-run test, versioning, leased runner in the cron tick, retries and audit.
- WhatsApp steps use the real WhatsApp sender. If no WhatsApp channel is connected, the send is recorded instead of failing.
- Placeholder billing ₹0.25 per send.

**Marketing site:** the home page was rebuilt around animated product stories.

**5 Dec 2026 (second pass):** the first real database test run found and fixed these:
- **Saving any WhatsApp template failed.** The regex `{1,512}` is over Postgres's limit of 255. Fixed in 0033.
- Workflow step logs and WhatsApp messages written in the same tick came out in random order (inbox "last message", merging of extracted answers). There is now a `seq` column.
- Per-agent voice choice is real: the builder lists Sarvam voices from `SARVAM_VOICES` and each call uses the chosen voice's Sarvam app. Before this, it showed mock voices that never reached calls.
- Workflow WhatsApp sends are charged at least the WhatsApp per-template price, never the ₹0.25 workflow rate.
- Placeholder packs: `whatsapp_starter` (₹12,000/yr, 500 conversations) and `workflows_starter` (₹6,000/yr, 1,000 sends).
- `.github/workflows/cron-tick.yml` calls the tick every 5 minutes. It waits for the `CRON_SECRET` GitHub secret.

**Last verification (5 Dec 2026, commit c5f6701):**
- Typecheck is clean everywhere. Unit tests pass: channels 48, billing 34, workflows 24, gbp 41, core 22.
- `next build` passes.
- Deployed to production; all routes return 200, there are no runtime errors, and the layout check is clean.

## 7. What is LEFT
### A. Owner actions (no code needed)
0. **Turn on the 5-minute scheduler:**
   - Make a new random secret.
   - In Vercel, set `CRON_SECRET` to it (Sensitive).
   - In GitHub, go to repo Settings → Secrets and variables → Actions → New secret, name it `CRON_SECRET` and use the same value.
   - Redeploy. Then run the "cron-tick" workflow once from the Actions tab; it should show HTTP 200.
1. **Rotate the Sarvam keys** that were pasted in chat (`sk_g3m…` and `sk_samvaad_…`), then update `SARVAM_API_KEY` in Vercel.
2. **Set real prices.** Every price below is a placeholder; change them in Admin → Packs and prices.
   - WhatsApp ₹1 per conversation plus ₹1 per template message. Meta charges about ₹0.80–1.10 per marketing template, so price above that.
   - GBP ₹2 per unit, and the ₹12,000/yr pack.
   - Workflow WhatsApp send ₹0.25, which is **below Meta's cost**, so raise it.
3. **WhatsApp setup:**
   - Meta Business account verified, WhatsApp Business app, and a **new number** (not one already on the WhatsApp app).
   - A system-user permanent token with `whatsapp_business_messaging` and `whatsapp_business_management`.
   - App secret and a verify token of your choosing.
   - Webhook URL `https://botbricks.vercel.app/api/webhooks/whatsapp`, subscribed to `messages`.
   - Get the templates approved.
   - Put the `WHATSAPP_*` vars in Vercel, then set `WHATSAPP_ENABLED=on`.
4. **Google Business Profile setup:**
   - Create a Google Cloud project and request GBP API access (Google's form; it takes days to weeks).
   - Enable the Account Management, Business Information and My Business APIs.
   - Create an OAuth client (Web) with redirect URI `https://botbricks.vercel.app/api/gbp/oauth/callback`. The `business.manage` scope needs OAuth app verification.
   - Set the `GOOGLE_GBP_*` vars, `GBP_TOKEN_KEY` and `GBP_ENABLED=on`.
5. **Voices:** in Sarvam, copy the BotBricks app once per voice you want (male/female × language) and give each copy a different speaker. Then set `SARVAM_VOICES` in Vercel.
5b. ~~**Google sign-in:**~~ DONE (2026-12-05).
   - Google Cloud project `botbricks`: the OAuth client "BotBricks web (Supabase)" is set up, and the consent screen is External and **In production**.
   - The branding links point at botbricks.vercel.app, its /legal/privacy and its /legal/terms. Authorized domains: the Supabase host and botbricks.vercel.app.
   - The Supabase Google provider is enabled and `https://botbricks.vercel.app/**` is in its redirect URLs. `GOOGLE_SIGNIN=on` is set in Vercel.
   - Verified: "Continue with Google" on /login opens Google's account chooser.
   - Google's screen says "continue to hjzispyoyrcognyharjo.supabase.co". Showing a BotBricks domain there needs a Supabase custom domain (a paid add-on).
6. **Cron:** Vercel Hobby runs the tick only once a day (03:30 UTC). For campaigns, WhatsApp, GBP sync and workflow waits to run during the day, call `/api/cron/tick` every 1–5 minutes from an external scheduler (e.g. cron-job.org) with header `Authorization: Bearer <CRON_SECRET>`. The other option is Vercel Pro with schedule `*/5 * * * *`. A more frequent schedule on Hobby makes every deploy fail.
7. Fill Admin → Settings → Billing: seller name, GSTIN, address, state.
8. Add the Razorpay keys and webhook, the SMTP email settings and `LLM_*`.
9. Get a lawyer to review `/legal/*`, then remove the draft banner.

### B. Engineering work (do one at a time and push after each)
1. ~~Run the DB test suites~~ DONE 5 Dec 2026; every suite passes.
2. Live end-to-end tests once the keys exist: one real WhatsApp conversation and template send, one real GBP connect and reply, and one workflow that calls, sends WhatsApp and waits.
3. ~~Voice choice per agent~~ DONE (code); it needs the Sarvam app copies plus `SARVAM_VOICES` (7A item 5).
4. ~~Google sign-in button~~ DONE (code, `GOOGLE_SIGNIN=on`); live since 2026-12-05.
5. Own voice pipeline: make `VOICE_PROVIDER=vobiz` selectable, and add transfer-to-human, voicemail detection and a deploy target. Every Vobiz detail is marked `TODO(verify-against-docs)`.
6. Known gaps:
   - Supabase email/login flows are only tested with a mock.
   - Impersonation does not tag reads of personal data.
   - There is no UI for `purgeTenantData()`.
   - The Sarvam inbound payload field names are guesses.
   - Razorpay and Vobiz have not been tested live.
   - One voice-server test is flaky under heavy parallel load.

## 8. How to verify after a change
```
pnpm install
pnpm -r typecheck
pnpm --filter @botbricks/channels test      # also billing, workflows, gbp, core, dashboards, web
pnpm --filter @botbricks/web build
```
After a push, wait for the Vercel deployment to be READY. Then open the live site and check `/`, `/login`, `/workflows`, `/whatsapp` and `/gbp/reviews`; the product screens redirect or 404 while their gates are off. Also check Vercel runtime errors.

## 9. Working rules
- Never touch the teacher tables in `public`. Never put secrets in the repo (it is public). Never create Supabase projects.
- Migrations are applied by hand as named migrations, and then the deploy schema file is regenerated.
- Do not commit `.taste-skill/` or `.claude/launch.json`.
- Commits end with the `Co-Authored-By` line the session provides.
- Money is integer paise; GST 18% is shown separately; calls happen only 9:00–21:00 IST; the wallet floor is ₹5.
- Parallel sub-agents in worktrees conflict in a set of known files:
  - `package.json`, `pnpm-lock.yaml`, `.env.example`, `DECISIONS.md`, `seed.sql`, the index barrels, and the generated schema file.
  - To resolve: union-merge the files, take ours for the lockfile and then run `pnpm install --no-frozen-lockfile`, and regenerate the schema. Watch for duplicate export names across packages; `billing` had `MeterInput` twice, now `ChatMeterInput` / `UnitMeterInput`.
- Agents are expensive in plan usage, so prefer one at a time.

## 10. Gotchas
- **Sarvam rejects any agent variable that is not declared** (422). Only the 11 declared variables are sent; contact values are merged into the greeting and instructions text.
- Sarvam outbound auth uses header `X-API-Key` with a **Samvaad workspace key** (`sk_samvaad_…`). A platform key (`sk_…`) is rejected.
- One-call test: `set -a; . ./.env; set +a; TEST_TO=+91XXXXXXXXXX npx tsx scripts/test-sarvam-call.mts`.
- The workflow WhatsApp adapter maps named variables to Meta's positional `{{1}}, {{2}}…`. Template variable order matters.

## 11. To continue in another Claude
Give it the repo, then say: *"Read HANDOFF.md, README.md and DECISIONS.md. Then do section 7B one item at a time, verify per section 8, and push after each."*

It will need access to the GitHub repo, the Vercel project (`atif60002-9526s-projects/botbricks`) and the Supabase project (`hjzispyoyrcognyharjo`). Provide any key through its secure credential form, never pasted into chat.

## 12. Meta Tech Provider, WhatsApp (added 14 Dec 2026)

This section is newer than the rest of this file; where they differ (for example the domain is now https://botbricks.in), trust this one. Full steps, video scripts and review answers: `docs/meta-tech-provider.md`.

### Where the work is
Branch `claude/epic-fermi-e96f8a` (commit `ff91394` and later). It is **not** merged into production.

### Done
- Meta app **BotBricks** created on 14 Dec 2026: app ID `1128967763431167`, business portfolio "Edcruiter" (`1640107981147635`), WhatsApp use case. Business verification shows Approved.
- "Connect with Meta" button (Embedded Signup v4), server code, a "WhatsApp and Meta" section on the privacy page, and tests. Typecheck, the new tests and `next build` passed on this branch. Never tried with a real Facebook popup or a real database.

### State on Meta, 14 Dec 2026
- App Review page says **Not submitted** (the onboarding page shows an "In review" badge; nothing was sent). App is Unpublished.
- App settings are empty: icon (1024x1024), category, privacy policy URL, terms URL, data deletion URL.
- No API test calls (all permissions show 0), no videos.

### To do, in order
"Claude" means the assistant can do it; "Owner" means only the owner can.

**Code**
1. Claude: merge production (`claude/funny-cannon-q7u6u3`) into the branch. One conflict on 14 Dec: `apps/web/src/app/whatsapp/actions.ts`.
2. Claude: fix two data deletion gaps: `apps/web/src/lib/compliance/purge.ts` leaves the WhatsApp channel, token and threads; `packages/jobs/src/retention.ts` does not delete WhatsApp message text (`conversation_events`).
3. Claude: let a school's own admin see the Connect button. On production `WhatsAppSettings.tsx` returns nothing unless `ctx.team` (BotBricks staff), but the school must sign in with its own Facebook.
4. Claude: typecheck, tests and build.
5. Owner says yes, then Claude pushes to production.

**Connect botbricks.in to Meta**
6. Vercel env (Claude guides, owner types the secrets): `WHATSAPP_ENABLED=on`, `WHATSAPP_APP_SECRET` (the **BotBricks** app's secret), `WHATSAPP_VERIFY_TOKEN`, `META_APP_ID`, `META_WA_SIGNUP_CONFIG_ID`, `WHATSAPP_GRAPH_VERSION=v27.0`. Redeploy.
7. Claude: webhook `https://botbricks.in/api/webhooks/whatsapp`, fields `messages` and `account_update`.
8. Claude: Facebook Login for Business settings (allowed domain botbricks.in) and configuration, token expiry **Never**; its ID is `META_WA_SIGNUP_CONFIG_ID`.

**App details on Meta**
9. Claude: icon (1024x1024), category, app domain `botbricks.in`, privacy `https://botbricks.in/legal/privacy`, terms `https://botbricks.in/legal/terms`, data deletion `https://botbricks.in/legal/privacy`.
10. Claude checks: on 5 Dec the legal pages had a "draft" banner (section 7A item 9). If still there, the owner gets them reviewed and it is removed.

**Test**
11. Owner: keep a spare phone number that is not on WhatsApp.
12. Claude and owner: switch WhatsApp on for a test business, connect that number, send a message.
13. Claude: make Meta's API test calls (Meta can take 24 hours to count them).

**Submit**
14. Owner records video 1: sending a message from BotBricks and receiving it on a phone.
15. Owner records video 2: creating a message template (WhatsApp Manager is allowed).
16. Claude writes the reviewer test instructions and finalises the answers (drafts in `docs/meta-tech-provider.md`).
17. Owner creates the reviewers' test login.
18. Owner checks everything, accepts Meta's terms and submits. A submission cannot be edited or cancelled while in review.

**After submitting**
- Wait for Meta (usually under a week). If something is rejected, fix it and resubmit.
- Once approved, publish the app (make it live).
- Each school connects its own number and adds its own payment method to WhatsApp.
- Set real WhatsApp prices (the ones in the app are placeholders).
- Complete Meta's yearly Data Use Checkup.

### Rules
- Do not click "Become a Tech Provider" or change anything on the live "edcruiter" Meta app, its templates or its number.
- The owner reads and accepts Meta's terms and types all secrets and passwords. Ask before submitting or publishing.
- Meta pages are opened in the owner's Chrome profile that holds the business's Meta login (the one named "Work").
