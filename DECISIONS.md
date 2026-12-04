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

## Shared Supabase project
29. BotBricks lives in its own `botbricks` schema inside the existing sloka-academics project (free tier: no second project). `scripts/build-botbricks-schema.sh` wraps the migrations; `0002_rls.sql` scopes to `current_schema()` so it can never touch `public`. Applied as migration `botbricks_schema_v1` (tables empty; seed catalogue not yet loaded). The app sets `search_path` via `BOTBRICKS_DB_SCHEMA=botbricks`. Teacher tables untouched; auth.users is shared, access is gated by `botbricks.memberships` + RLS.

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
