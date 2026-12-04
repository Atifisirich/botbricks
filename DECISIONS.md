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
