# BotBricks — Build AI agents for your business, brick by brick.

Multi-tenant platform for no-code AI agents (Calling first; WhatsApp, Google Business Profile, Workflows later).

## Status
| Phase | State |
|---|---|
| 1 Foundation: schema + RLS + roles + packs/entitlements + audit | **Done** (DB layer, tested) |
| 2 Agent builder, templates, mock provider | Core done (templates seeded, mock provider, disclosure); **UI pending** |
| 3 Contacts/campaigns/dispatcher/results | Dispatcher + post-call processor done and tested against Postgres (window, DNC, wallet, fair concurrency, retries, idempotent billing); import/results UI pending |
| 4 Dashboards | Validated widget schema done; editor/AI pending |
| 5 Billing | Billing math done + tested (pulses, bundles, pro-rate, GST); Razorpay/invoices pending |
| 6 Sarvam adapter | Adapter A ported from Edcruiter + tested with mocked HTTP; needs real keys for live calls |
| 7 Own pipeline | STT/TTS/chat/VAD/audio ported to `packages/voice-engine`; Vobiz stream server pending |
| 8 | Pending |

## Local setup (plain Postgres 16)
```bash
pnpm install
export PGPASSWORD=postgres
pnpm db:reset            # builds DB `botbricks` from supabase/migrations + seed.sql
pnpm test                # core + channels unit tests
pnpm db:test             # RLS cross-tenant tests (creates DB botbricks_rls_test)
```
With Supabase CLI: `supabase db reset` (applies `supabase/migrations`, `supabase/seed.sql`). Copy `.env.example` to `.env`.

## Layout
`packages/core` domain logic · `packages/channels` adapter interfaces + mock provider · `packages/db` RLS tests · `supabase/` migrations+seed · see `DECISIONS.md`.

## Onboarding a tenant (current: SQL; super-admin UI pending)
Insert `tenants`, `memberships` (role `tenant_admin`), `tenant_subscriptions` + `entitlements` for the chosen pack, and a `wallets` row.
