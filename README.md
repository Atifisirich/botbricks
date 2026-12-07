# BotBricks — Build AI agents for your business, brick by brick.

Multi-tenant, no-code platform for AI agents. **Calling Agents** are live (outbound campaigns, inbound, on-demand calls, results, dashboards, wallet billing with GST invoices). WhatsApp, Google Business Profile and AI Workflows are architecture-ready and shown as "Coming soon" with a Notify-me capture.

## Status
| Area | State |
|---|---|
| Schema, RLS, roles, packs/entitlements, audit | Done, tested against real Postgres |
| Agent builder, templates, mock provider, AI disclosure | Done |
| Contacts, DNC, campaigns, dispatcher, results, exports | Done |
| Dashboards (validated widget schema, AI panels) | Done |
| Billing (Razorpay, wallet, GST invoices) | Done; needs real keys |
| App shell, home, product placeholders, compliance (export, retention, deletion request) | Done |
| Sarvam adapter | Done and unit-tested; live calls need real keys |
| Own voice pipeline (`apps/voice-server`) | In progress (see roadmap) |
| Auth, team management, super-admin | Separate slice |

## Architecture
```mermaid
flowchart LR
  U[Browser] --> W[apps/web<br/>Next.js on Vercel]
  W -->|service role, tenant_id scoped| DB[(Postgres / Supabase<br/>schema botbricks + RLS)]
  W --> RZP[Razorpay]
  W --> LLM[OpenAI-compatible LLM]
  CRON[Cron scheduler] -->|Bearer CRON_SECRET| W
  WK[apps/worker<br/>dispatcher + post-call] --> DB
  WK -->|VoiceProvider interface| P{Provider}
  P --> M[mock]
  P --> S[Sarvam managed agents]
  P --> V[apps/voice-server<br/>Plivo stream + STT/LLM/TTS]
  S -->|signed webhook| W
  V --> DB
```
Layout: `apps/web` UI and server actions · `apps/worker` dispatcher/post-call · `apps/voice-server` own pipeline · `packages/core` domain rules (phone, calling window, entitlements, widgets) · `packages/channels` provider interfaces + mock/Sarvam/Vobiz · `packages/billing` money, Razorpay, invoices · `packages/dashboards` queries and defaults · `packages/voice-engine` STT/TTS/VAD/audio · `packages/config` brand and platform constants · `supabase/` migrations + seed · `scripts/` ops scripts · `e2e/` Playwright smoke.

Key rules: every tenant table has `tenant_id` + RLS; tenant scope comes only from the session, never request input; money is integer paise; calling window 9 am–9 pm IST is enforced in code and by a DB check. Details in [DECISIONS.md](DECISIONS.md).

## Local setup
```bash
pnpm install
service postgresql start            # Postgres 16
export PGPASSWORD=postgres
pnpm db:reset                       # builds DB `botbricks`: migrations + catalogue seed
pnpm seed:demo                      # optional: "Sloka Demo School" (prints DEMO_TENANT_ID)
cp .env.example .env                # set DEMO_TENANT_ID from the seed output
set -a; . ./.env; set +a
pnpm --filter @botbricks/web dev    # http://localhost:3000
```
Until auth lands, the app reads `DEMO_TENANT_ID`, `DEMO_USER_ID`, `DEMO_ROLE` (see `apps/web/src/lib/session.ts`).

Scripts: `pnpm seed:catalogue` (idempotent catalogue load, safe in production) · `pnpm seed:demo [-- --reset]` · `pnpm test` · `pnpm db:test` (RLS) · `pnpm e2e` (browser smoke) · `pnpm typecheck`.

## Environment variables
Copy `.env.example`; it is the source of truth and is commented.

| Variable | Needed | Purpose |
|---|---|---|
| `DATABASE_URL` | always | Postgres connection string |
| `BOTBRICKS_DB_SCHEMA` | shared Supabase | `botbricks` to use its own schema; empty otherwise; never `public` |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | auth/storage | Supabase client keys (service key is server only) |
| `APP_BASE_URL` | always in prod | Public URL for webhook callbacks |
| `WEBHOOK_SIGNING_SECRET` | Sarvam | Signs per-call webhook tokens |
| `PII_ENCRYPTION_KEY` | reserved | AES-256-GCM key |
| `CRON_SECRET` | cron | Bearer secret for scheduled routes |
| `DEMO_TENANT_ID`, `DEMO_USER_ID`, `DEMO_ROLE` | until auth | Placeholder session |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | AI dashboards | OpenAI-compatible endpoint |
| `GBP_ENABLED`, `GOOGLE_GBP_CLIENT_ID`, `GOOGLE_GBP_CLIENT_SECRET`, `GOOGLE_GBP_REDIRECT_URL`, `GBP_TOKEN_KEY` | Google Business Profile | Feature flag, OAuth client, 32-byte key encrypting per-tenant Google tokens (see DECISIONS GBP-1..10) |
| `VOICE_PROVIDER` | always | `mock`, `sarvam` or `pipeline` |
| `SARVAM_API_KEY`, `SARVAM_ORG_ID`, `SARVAM_WORKSPACE_ID`, `SARVAM_APP_ID`, `SARVAM_APP_VERSION`, `SARVAM_CONNECTION_ID`, `SARVAM_AGENT_NUMBER` | Sarvam | Managed agent app + telephony |
| `PLIVO_*`, `VOICE_SERVER_PUBLIC_URL`, `VOICE_STT_*`, `VOICE_TTS_*`, `VOICE_LLM_*`, `USD_INR`, `*_INR_*` | own pipeline | Plivo telephony, voice server and cost meter |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_ALLOW_TEST` | billing | Payments; test keys are refused in production unless allowed |
| `RESEND_API_KEY`, `EMAIL_FROM`, `SENTRY_DSN` | reserved | Not read by code yet |

Seller (GST invoice) details are **not** env vars: a super admin edits them at `/admin/settings/billing` (stored in `platform_settings`).

## Deployment
Full checklist: [DEPLOYMENT.md](DEPLOYMENT.md). Summary:

**Supabase shared-schema install** (when BotBricks shares an existing project):
1. `bash scripts/build-botbricks-schema.sh` regenerates `supabase/deploy/botbricks_schema.sql` (all migrations wrapped into schema `botbricks`; nothing touches `public`).
2. Apply that file once (SQL editor or migration). Re-generate and apply only the new migration on upgrades.
3. In the Supabase dashboard add `botbricks` to **API → Exposed schemas** only if you use PostgREST; the app itself connects with `DATABASE_URL` and `search_path=botbricks`.
4. `BOTBRICKS_DB_SCHEMA=botbricks DATABASE_URL=… CONFIRM_SEED_CATALOGUE=1 pnpm seed:catalogue` loads products, packs and templates (safe to repeat).

**Vercel:** import the repo, root directory `apps/web`, framework Next.js, install command `pnpm install --frozen-lockfile` at the repo root, build `pnpm --filter @botbricks/web build`. Set the env vars above for Production. Use the pooled (port 6543) connection string on serverless.

**Cron** (Vercel Cron or any scheduler): call the cron routes with `Authorization: Bearer $CRON_SECRET`: campaign dispatch every minute, subscription/renewal/low-balance maintenance daily, retention enforcement daily (`enforceRetention()` in `apps/web/src/lib/compliance/retention.ts`). Vercel Hobby only allows daily crons, so use an external scheduler for the per-minute dispatcher.

## Voice providers
`VOICE_PROVIDER_DEFAULT` picks the provider behind the `VoiceProvider` interface; agents and campaigns do not change.
* `mock`: simulated calls, no network, deterministic; default for dev, demos and tests.
* `sarvam`: Sarvam managed voice agents (adapter A). One shared Sarvam app serves all tenants.
* `pipeline`: our own pipeline (Plivo telephony into `apps/voice-server`). Outbound only.

### Sarvam setup
1. Create an app in the Sarvam Voice Agents dashboard and paste the instructions from [docs/sarvam-app-instructions.md](docs/sarvam-app-instructions.md).
2. Declare **exactly** these agent variables on the app: `agent_name business_name language languages opening_line instructions knowledge data_to_collect outcomes max_minutes transfer_number`.
3. Add a telephony connection and number; copy org, workspace, app, connection ids into the `SARVAM_*` vars; set `WEBHOOK_SIGNING_SECRET` and a public `APP_BASE_URL`.
4. Smoke test one call: `TEST_TO=+91XXXXXXXXXX npx tsx scripts/test-sarvam-call.mts`.

**Gotcha: "undeclared variable".** Sarvam rejects the whole call if we send any agent variable the app has not declared. Contact fields (`student_name`, `fee_due`, …) are therefore merged into `opening_line` and `instructions` and never sent as their own variables. If you add a variable to `agentVariables()`, declare it on the Sarvam app first (and bump `SARVAM_APP_VERSION`).

## AI Workflows
`packages/workflows` (pure: zod definition, trigger matching, conditions, IST waits, dry run, templates, `WhatsAppSender`) + the runner in `packages/jobs/src/workflows.ts` + UI at `/workflows`. Switched on by `products.launched` for `workflows` **or** `WORKFLOWS_ENABLED=on`, and each tenant needs an unexpired `workflows` entitlement. The cron tick (`runTick`) starts scheduled / new-contact runs and executes due runs; migration `0032_workflows.sql`.

### Emitting events (other channels)
```ts
import { emitWorkflowEvent, emitConversationCompleted, safeEmit } from "@botbricks/jobs";
// A conversation (any channel) that lives in `conversations` is final: matching uses the row, its extracted_results and contact.
await safeEmit(() => emitConversationCompleted(pool, tenantId, conversationId));
// Anything else, e.g. a Google review:
await safeEmit(() => emitWorkflowEvent(pool, { tenantId, type: "gbp.review.received", subjectId: reviewId,
  context: { eventType: "gbp.review.received", review: { rating: 2, text: "..." } } }));
```
* Call it after your own transaction has committed. It is idempotent: one run per workflow and `type:subjectId`, so retries and duplicate webhooks are harmless.
* `safeEmit` logs and swallows errors so a workflow problem never breaks the caller. It is a cheap no-op while workflows are off or the tenant is not entitled.
* Event types: `conversation.completed` (set `channel` to `voice` / `whatsapp`), `campaign.completed`, `contact.added` (polled by the tick, no emit needed), `gbp.review.received`. Context fields conditions can read are listed in `FIELD_RE` (`packages/workflows/src/definition.ts`).
* WhatsApp sending: when `@botbricks/channels` exports `sendWhatsAppTemplate({ tenantId, to, templateName, language, variables })`, the runner uses it automatically (`variables` is a `Record<string,string>` keyed by position or name); until then the step is recorded, not sent, and not billed. `WORKFLOWS_WHATSAPP=mock` forces record-only.

## Security notes
* Tenant isolation: RLS on every tenant table (tested in `packages/db`), plus `tenant_id` in every server query. The web server uses a privileged connection, so scoping in code matters as much as RLS.
* Tenants cannot write money tables, even admins; credits arrive only from verified Razorpay webhooks.
* Secrets only in env or the host's secret store; `provider_configs` holds none. Webhook secrets are shown once; API keys are stored as hashes.
* Exports drop credentials. Deletion is a logged request executed by a super admin; invoices and payments are retained for tax law.
* AI disclosure and recording notice are enforced on every opening line; the calling window and DNC list are checked at dispatch.
* Scripts refuse non-local databases without an explicit `CONFIRM_*=1` and refuse `BOTBRICKS_DB_SCHEMA=public`.
* Legal pages are placeholders marked for legal review.

## Testing
`pnpm test` (unit + real-Postgres integration, needs local Postgres), `pnpm db:test` (RLS), `pnpm typecheck`, `pnpm e2e` (builds the app, seeds DB `botbricks_shell_test`, walks pages with Playwright, writes `docs/screenshots`; Playwright and Chromium are expected to be pre-installed).

## Roadmap
1. Supabase auth, team invites, super-admin console.
2. Runtime wiring: dispatcher + post-call in production, provider webhooks, cron routes.
3. Own voice pipeline in production (host `apps/voice-server`, test with Plivo).
4. WhatsApp Business agents, then Google Business Profile agents, then Workflow builder.
5. Email notifications (Resend), Sentry, recording storage and signed playback.

## Onboarding a tenant
Until the super-admin UI exists: insert `tenants`, a `tenant_admin` membership, and use `startTerm()` from `@botbricks/billing` (see `scripts/seed-demo.ts`) for subscription + entitlements, plus a `wallets` row.
