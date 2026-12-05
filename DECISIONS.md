# DECISIONS

| # | Decision | Why |
|---|----------|-----|
| 1 | pnpm monorepo (`apps/*`, `packages/*`) | Shared typed domain logic between web, worker, and adapters. |
| 2 | Queue = **pg-boss** on Postgres | No extra Redis to run; durable; singleton keys give idempotency; same DB as data. |
| 3 | Tenancy by `tenant_id` + RLS on every tenant table | Spec §9/§10. Helpers `is_member`, `has_role`, `is_platform_admin` are SECURITY DEFINER to avoid policy recursion. |
| 4 | Money tables (`wallets`, `wallet_transactions`, `invoices`, `usage_records`, subscriptions, entitlements, rate cards) are **not writable by tenants**, even admins | Prevents self-crediting; writes come from service-role worker / webhooks only. Enforced + tested. |
| 5 | Money in integer **paise** | No float drift in billing/GST. |
| 6 | Idempotency via unique constraints (`wallet_transactions(kind,ref_type,ref_id)`, `usage_records(conversation_id,product_id)`, `conversation_events(conversation_id,provider_event_id)`) | Webhooks and post-call processing may repeat. |
| 7 | `audit_logs` append-only via trigger | Spec §10. |
| 8 | Calling window 9–21 IST enforced in code **and** by DB CHECK on campaigns | Hard legal limit; tenants can only narrow. |
| 9 | Contacts `phone` CHECK `^\+91[6-9]\d{9}$` | E.164 India only at DB level. |
| 10 | Widget config = strict zod schema (`packages/core/src/widget.ts`); AI emits only this JSON | Spec §5: AI never writes SQL or crosses tenants. |
| 11 | `ChannelAdapter` / `VoiceProvider` interfaces; mock provider first | Spec §7; whole product demoable without real calls. |
| 12 | Tests use real Postgres 16 + a tiny `auth.uid()` shim (`supabase/test-shim.sql`) | Same RLS semantics as Supabase without needing Docker. |
| 13 | Extra-agent add-on = ₹10,000/yr **placeholder** | Spec says "to be decided"; editable by super admin. |
| 14 | LLM = single OpenAI-compatible endpoint via env | Spec leaves endpoint unspecified. |
| 15 | Secrets only in env; `provider_configs` holds no keys | Spec §0.4. |
| 16 | **Voice stack = TypeScript port of Edcruiter's pipeline**, not Python/Pipecat (changes spec §7.2 Adapter B / plan phase 7) | Owner's own working code: Sarvam STT/TTS/chat over fetch, VAD, G.711 audio, cost meter (`packages/voice-engine`). One language across the repo; no second runtime to deploy. Vobiz `<Stream>` WebSocket server will be a Node `ws` service reusing it. Pipecat remains an option behind the same `VoiceProvider` interface. |
| 17 | Adapter A (Sarvam managed agents) ported from Edcruiter's `placeSarvamCall`/`finishLiveCall` | One shared Sarvam app; tenant/agent content sent as `agent_variables`; per-call HMAC-signed webhook token; end-of-call result normalised to `ConversationResult`. Instructions template in `docs/sarvam-app-instructions.md`. |
| 18 | Razorpay + call-billing/top-up/invoice logic to be ported from Edcruiter in phase 5 (`razorpay.ts`, `callBilling*.ts`, `callTopups.ts`, `invoicePdf.ts`) | Already proven in production on the owner's other app; adapt to paise + multi-product packs. |

## Contacts / campaigns / results (agent report)
19. Contact import is a route handler (`/contacts/import/api`), not a server action (1 MB body cap vs 5 MB files).
20. DNC numbers are dropped at import and recorded `skipped_dnc` at campaign creation; the dispatcher checks again.
21. Campaign contacts are snapshotted at creation and the agent version is pinned.
22. Results rows are keyed by contact (campaign slot in campaign scope; contact across campaigns in agent scope).
23. A single on-demand call = one-contact campaign (concurrency 1, 1 attempt) through the same dispatcher/window/DNC/billing rules.
24. Cost estimates are GST-exclusive (wallet deductions carry no GST); 18% GST is shown beside them.
25. Tenants may only re-point their own platform-provisioned numbers at an agent.
26. Webhook secrets stored plaintext (needed to sign); API keys hash-only (sha256 + 12-char prefix).
27. Webhook events limited to `conversation.completed` and `campaign.completed`.
28. Retry outcomes offered: no_answer, busy, voicemail, failed.

### Known gaps
Webhook delivery and REST route for API keys not built; recording playback needs a signing route; branch-level result filtering; worker should mark campaigns `completed`; sentiment scale (mock emits >1).

## Auth / tenancy / super admin
30. Identity = Supabase Auth (`@supabase/ssr`, JWT verified with `auth.getUser()` in middleware and `getSession()`); DB access stays on `pg`. Session = user + active tenant (cookie `bb_tenant`, honoured only if it matches a membership) + role + branch_ids + isPlatformAdmin. Users with no tenant go to `/onboarding`; a super admin with no tenant gets the nil-UUID tenant (reads return nothing).
31. Signup: sign in first with the given password; existing auth users (teachers) just get a new tenant. New users get `bb_signup` metadata and the tenant is provisioned on first confirmed callback (or immediately when confirmations are off). Only BotBricks tables are written.
32. First super admin seeded from `PLATFORM_ADMIN_EMAILS`, only for a confirmed email.
33. Team: invitations table (`0020_auth_tenancy.sql`), sha256-hashed token, 7-day expiry, bound to the invited confirmed email. Seats = members + open invites vs `entitlements.max_users` (max over unexpired); a tenant with no entitlement gets 1 seat. Last admin cannot be demoted/removed.
34. Expired tenants are read-only (`requireWrite`); suspended tenants are redirected to `/account-suspended`.
35. Impersonation: `bb_impersonate` cookie (2h, admin-only); start/stop audited; every mutating request while impersonating is audited with `impersonating_admin_id` (middleware tags `x-bb-method`/`x-bb-path`). Domain audit rows written by other slices do not carry the id automatically.
36. Wallet adjustments by super admin: `wallet_transactions(kind='adjustment', ref_type='admin_adjustment')` + balance update + audit in one transaction, reason mandatory.

## Shared Supabase project
29. BotBricks lives in its own `botbricks` schema inside the existing sloka-academics project (free tier: no second project). `scripts/build-botbricks-schema.sh` wraps the migrations; `0002_rls.sql` scopes to `current_schema()` so it can never touch `public`. Applied as migration `botbricks_schema_v1` (tables empty; seed catalogue not yet loaded). The app sets `search_path` via `BOTBRICKS_DB_SCHEMA=botbricks`. Teacher tables untouched; auth.users is shared, access is gated by `botbricks.memberships` + RLS.

## Runtime wiring (Vercel serverless)
30. Worker logic lives in `packages/jobs` (`@botbricks/jobs`): `runTick`, `dispatchTick`, `processResult`, `ingestVoiceEvent`, `runDaily`, outbound webhooks, inbound handler. `apps/web` `/api/cron/*` and the `apps/worker` loop call the same idempotent ticks; both can run together.
31. Vercel Cron: `/api/cron/tick` once a day at 03:30 UTC (Hobby rejects the whole deploy for anything more frequent; use an external pinger or Pro for `*/5`), `/api/cron/daily` at 02:30 UTC, bearer `CRON_SECRET`. `vercel.json` is in `apps/web` (move it if the Vercel project root is the repo root).
32. `VOICE_PROVIDER=mock|sarvam`. In mock mode the tick itself settles mock calls (no webhook exists). Vobiz/own pipeline plugs in behind `VoiceProvider` later.
33. All provider webhooks funnel through `ingestVoiceEvent`: unique `(conversation, provider_event_id)` event row + `processed_at` guard; duplicates and unknown calls return 200; bad token/signature 401; processing errors 500 so the provider retries. `doNotContact`/opt-out adds tenant DNC.
34. Stale `queued/in_progress` calls older than 30 min are closed as `failed` through `processResult` (nothing billed, retry rules apply); a later real webhook is a harmless duplicate.
35. Campaigns are marked `completed` by the tick (nothing left in pending/retry/dialing, or `ends_on` passed) and lazily by the progress page; both paths use one status flip so `campaign.completed` is queued once.
36. Outbound webhooks: durable `webhook_deliveries` (unique per webhook+event+subject), HMAC-SHA256 over `${timestamp}.${body}` (`x-botbricks-signature`, `x-botbricks-timestamp`), backoff 1m/5m/30m/2h/6h/24h then `failed`, 2xx = delivered, redirects never followed, URL re-validated and every resolved IP must be public at delivery. Residual DNS-rebinding window between our lookup and fetch's own lookup is accepted for now.
37. Public REST API v1 under `/api/v1` (API key => tenant), DB fixed-window rate limit per key (`API_RATE_LIMIT_PER_MIN`, default 120), OpenAPI at `/api/v1/openapi.json`. `POST /calls` is the on-demand campaign path plus one inline dispatch tick when inside the calling window.
38. Minimum wallet to start a call/campaign = spendable balance (balance + credit limit) >= Rs 5 (`MIN_BALANCE_TO_CALL_PAISE`), enforced in dispatcher, campaign start, on-demand and API. Running calls may still dip the wallet below zero. Entitlement expiry is also checked at start.
39. Retention purge (`tenants.retention_days`): deletes transcripts, recordings and call summaries; keeps conversation rows, usage/wallet/invoices, extracted results and audit logs; one append-only audit row per purge.
40. Mail: `Mailer` interface; console no-op by default, SMTP via nodemailer when `SMTP_*` + `MAIL_FROM` set (any provider incl. Resend SMTP). No vendor HTTP API guessed.
41. Recordings: `/api/recordings/<conversationId>` (session-scoped) redirects to a 5-min signed Supabase Storage URL for object paths (needs `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, bucket `RECORDINGS_BUCKET`, default `recordings`) or to the http(s) URL as stored.
42. Inbound: `/api/webhooks/voice/sarvam/inbound?s=<HMAC(WEBHOOK_SIGNING_SECRET,"inbound:sarvam")>` maps the called number via `phone_numbers`. Payload field names are tolerant guesses (TODO verify against a real Sarvam inbound event).
## App shell, demo seed, compliance (shell slice)
30. Global shell = server `AppShell` + client `Nav` in the root layout; if there is no usable session the shell is skipped (login pages render bare). Shell failures never break a page. Sidebar has Home, Agents, Contacts, Campaigns, Results, Dashboards, Billing, Settings (Integrations, Data and privacy) and a product switcher.
31. Coming-soon products share one data-driven route `/products/[slug]` (copy in `lib/products.ts`); "Notify me" writes `product_interest` (migration 0005, one row per tenant+user+product, RLS: members read, own-row write).
32. Onboarding checklist completion is derived from counts (agents, contacts, campaigns, dashboards+calls), never stored.
33. Seeds are idempotent: `supabase/seed.sql` uses ON CONFLICT / WHERE NOT EXISTS (never overwrites super-admin edits); `seed:demo` uses deterministic ids (sha1 of a key) + ON CONFLICT DO NOTHING; non-local DBs need `CONFIRM_SEED_*=1`; `BOTBRICKS_DB_SCHEMA=public` is refused. Root package is now `"type": "module"` with tsx/pg devDependencies for scripts.
34. Demo wallet is topped up by (Rs 5,000 + demo usage) so the displayed balance is exactly Rs 5,000. All demo contacts are `+91 90000 xxxxx`.
35. Data export: JSON or hand-written store-only ZIP (no dependency) of every table with a `tenant_id` column (auto-discovered), minus `webhooks.secret` and `api_keys.key_hash`; tenant_admin only, honours `exports_enabled`, audited, 200k rows/table cap.
36. Deletion is a soft request recorded in `audit_logs` (`tenant.deletion_requested/cancelled/purged`); state is derived from the latest entry. `purgeTenantData` (super admin only, no tenant UI) deletes operational/personal data but keeps tenant row (suspended), invoices, payments, wallet transactions, usage, subscriptions and audit logs for GST/audit retention, and returns recording paths for storage cleanup.
37. Retention: `tenants.retention_days` chosen from 30/90/180/365/730, default 365 when null. `enforceRetention()` (to be called daily by cron) deletes transcripts and detaches recording paths; extracted results and billing are kept.
38. Seller billing details live in `platform_settings['billing']` (merged, not replaced), edited at `/admin/settings/billing`, gated by `isPlatformAdmin`; GSTIN format and state-code match validated. `PLATFORM_*` env vars removed from `.env.example`.
39. Legal pages (`/legal/privacy|terms|consent`) are placeholder text with a visible "not reviewed by a lawyer" banner; the auth middleware must keep `/legal/*` public.

## Branch scope gaps, PDF fonts, money formatting (Dec 2026)
40. API keys carry `branch_ids` (empty = every branch). A branch-restricted admin can only create keys inside their branches (empty request = their own set) and only sees/revokes keys wholly inside them. Every `/api/v1` route filters by the key's branches with the same rule as the UI (call branch, else agent branch); `POST /contacts` and `POST /calls` accept `branch_id`, required when a multi-branch key has to create a list.
41. DNC entries carry `branch_id` (who added it, or the call's branch for automatic opt-outs). It only controls who can SEE/remove an entry; blocking stays tenant-wide, so a number listed by any branch is never called by any branch.
42. Scheduled reports: recipients are filtered to members who can see the dashboard (same rule as the dashboard list) at creation and again at send time; one PDF is rendered per distinct branch set so nobody receives other branches' figures. Management UI is a section on the dashboard page (max 5 schedules per dashboard, 50 recipients each).
43. Campaign wizard and on-demand call have a branch picker; empty = inherit from list/agent. Unrestricted members may now file an on-demand call under a branch.
44. Wallet widgets stay tenant-wide on purpose: the wallet is one per tenant, and hiding the balance from branch staff would stop them seeing why calls stopped.
45. One rupee formatter: `formatInr` in `@botbricks/core` (exact BigInt maths, Indian grouping `₹12,34,567.89`); `@botbricks/billing` re-exports it.
46. PDFs use `@botbricks/pdf-text`: Noto Sans Latin subset (with ₹) embedded as a real font; Devanagari/Telugu shaped by fontkit (GSUB+GPOS) and drawn as glyph outlines, because pdf-lib ignores GPOS offsets and detaches vowel signs. Indic text in PDFs is therefore not selectable. Fonts live base64-encoded in `src/fonts.generated.ts` so serverless bundles never read font files. fontkit's GPOS crashes on null mark anchors in Noto Sans Telugu ("శ్రీ"); such runs retry with mark features off.

## Google Business Profile agents (product `gbp`, migration 0031)
GBP-1. Code lives in `packages/gbp` (Google REST adapter over fetch, OAuth, token crypto, mock provider, rules, AI drafting, DB service); `packages/jobs` adds the event sink and the cron step; `apps/web` has `/settings/integrations/google`, `/gbp/reviews`, `/gbp/posts` and `/api/gbp/oauth/{start,callback}`.
GBP-2. Google APIs used: Account Management v1 (accounts), Business Information v1 (locations, readMask), My Business v4 `accounts.locations.reviews` list/updateReply and `accounts.locations.localPosts` create. The Q&A API was discontinued by Google on 3 Nov 2025, so Q&A is not built.
GBP-3. Per-tenant tokens: no earlier per-tenant secret pattern existed, so refresh/access tokens are AES-256-GCM encrypted with env `GBP_TOKEN_KEY`, tenant id as associated data (a copied ciphertext fails in another tenant). Exports strip them; tenant purge deletes them; disconnect wipes them and revokes at Google.
GBP-4. OAuth `state` = HMAC(tenant, user, nonce, 10-min expiry) plus an httpOnly nonce cookie; the callback must match the signed-in user and tenant. Consent uses `access_type=offline&prompt=consent`; a grant without `business.manage` or without a refresh token is refused.
GBP-5. A review = one conversation (channel `gbp`, inbound, provider `google`|`gbp_mock`, provider_ref `<tenant>/<review name>`), stored `completed` + `processed_at` at ingestion because voice code treats queued/in_progress rows as live calls (concurrency, stale-call closer, mock settling). The reply lifecycle is `gbp_reviews.status`. Extracted fields (`rating, topic, sentiment, needs_follow_up`) go to `extracted_results` so results, dashboards, exports and webhooks work unchanged.
GBP-6. Approval: tenant admins and agent managers edit/approve/publish (viewers never); connecting Google, mapping listings and auto-publish are tenant-admin only. Auto-publish is per listing and only for 4–5 star reviews whose draft is non-empty and not flagged for follow-up. Every edit (before/after), approval, publish, failure, skip and post action is in `audit_logs`.
GBP-7. Billing: 1 unit per published reply (usage unit `conversation`, idempotent per conversation) or post (unit `message`, idempotent via `gbp_posts.usage_record_id`), bundled units first, then wallet at the `gbp` rate card through `meterUnits` in `@botbricks/billing`. PLACEHOLDER rate Rs 2.00 (200 paise) and PLACEHOLDER pack `gbp_starter` (Rs 12,000/yr, 100 bundled units) until the owner prices it. Publishing is refused when neither bundle nor wallet covers one unit.
GBP-8. Gate: `products.launched` for `gbp` (DB row or the tile in `lib/products.ts`) OR `GBP_ENABLED=on`, AND an unexpired `gbp` entitlement. The cron step is a no-op otherwise and never throws into the calling tick.
GBP-9. Events (same envelope/signing as calls): `gbp.review.received` (new review + draft + extracted), `conversation.completed` (reply published, answered on Google, or skipped; data carries `channel: "gbp"`), `gbp.post.published`.
GBP-10. Sync: newest-first, stops at the first known unchanged review, at most 3 pages and `GBP_MAX_NEW_PER_SYNC` new drafts per listing per run, listings re-synced after `GBP_SYNC_MINUTES` (30). Reviews already answered on Google are recorded as `replied_externally` (no draft, no LLM spend, no charge).
## AI Workflows (Dec 2026)
47. Definitions are strict zod JSON (`@botbricks/workflows`): one trigger, optional conditions, ordered steps; a condition branch holds simple steps only (no nesting) to keep the builder readable. Max 30 steps, waits total at most 30 days. Contact steps are refused at publish for triggers without a contact (schedule, campaign.completed, review).
48. Run cursor = finished step ids + branch choices in `workflow_runs.state`; each step's database effects and its "done" mark commit in one transaction (savepoint per step), so a step is never repeated. Email and WhatsApp are at-least-once (a crash between sending and committing re-sends on retry). Webhook steps reuse `webhook_deliveries` (event `workflow.step`, unique per run+step), so signing, SSRF re-checks and 1m..24h retries are shared.
49. Runs are leased by the cron tick (`FOR UPDATE SKIP LOCKED`, 5-minute lease); waits and retries set `next_run_at`. Step retries back off 1, 5, 15, 60 minutes; the 5th failure fails the run. Deliberate failures (deleted agent/webhook/list, plan expired) fail at once; DNC numbers are skipped.
50. Dedupe: unique `(workflow_id, dedupe_key)`; keys are `type:subjectId`, `schedule:<slot ISO>`, `manual:<uuid>`. `contact.added` is polled from `contacts.created_at` past a per-workflow cursor (no hooks in every import path); switching a workflow on (or changing its trigger) moves the cursor to now, so nothing back-fills. Schedule slots older than 26 h are skipped.
51. Call step = a one-contact campaign through the normal dispatcher (window, DNC, wallet floor, entitlement re-checked at dial time). The runner checks them first so the log explains: outside 9 am–9 pm IST the run waits for 9 am IST, DNC skips, low wallet retries.
52. Runs pin the version they started on; disabling a workflow cancels in-flight runs at their next step. Runs and step logs are written only by the service role (0032 replaces 0002's manager_write on workflow_runs); members read.
53. Editing: tenant_admin and agent_manager without branch restriction (workflows act on every contact of the business); viewers and branch-restricted members read only. Create, save draft, publish, enable/disable, delete and manual runs are audited.
54. Test run = dry run (no side effects) against a recent conversation or a built-in sample; it shows when each step would happen in IST.
55. Billing: one `usage_records` row per run (unit `message`, unique on the new `workflow_run_id`) counting steps that send something (WhatsApp actually sent, webhook, team email) at a **placeholder** ₹0.25 per send (`WORKFLOW_RATE_CARD_PLACEHOLDER`, overridden by a `rate_cards` row for product `workflows`); bundled units used first; wallet transaction `ref_type='workflow_run'`. Calls started by workflows are billed per minute as calls, not here. A sent WhatsApp step is charged at least the `whatsapp` rate card's `message_rate_paise` (the WhatsApp campaign price per template), because Meta bills per template message and ₹0.25 would sell marketing templates below cost.
56. Sarvam voices: `SARVAM_VOICES` (JSON list of `{id,name,languages,appId?,appVersion?}`) feeds the builder's voice list and picks the Sarvam app per call; each extra voice is a copy of the main Sarvam app with another speaker. Missing/invalid = one `sarvam-default` voice on the main app. Unknown voice ids (old mock ids) fall back to the main app.
57. Event and step logs order by an identity `seq` (0033), not `created_at, id`: rows written in one tick share the run's logical clock.
