/**
 * Product tiles (home + product switcher). `launched` mirrors the products table (spec §12: others show "Coming soon").
 * Placeholder copy for the not-yet-launched products lives here so the pages stay data-driven.
 */
export interface ProductTile {
  slug: "calling" | "whatsapp" | "gbp" | "workflows";
  name: string; blurb: string; launched: boolean; href: string;
  /** Short plain-language pitch for the coming-soon page. */
  pitch?: string; examples?: string[];
  /** How the platform is already prepared for it (architecture-ready, not built). */
  architecture?: string[];
}
export const PRODUCT_TILES: readonly ProductTile[] = [
  { slug: "calling", name: "Calling Agents", blurb: "AI voice calls, outbound and inbound.", launched: true, href: "/agents" },
  { slug: "whatsapp", name: "WhatsApp Agents", blurb: "AI chat on WhatsApp Business.", launched: false, href: "/products/whatsapp",
    pitch: "The same no-code agent you build for calls, answering and following up on WhatsApp.",
    examples: ["Reply to admission and fee questions in Hindi, Telugu or English", "Send fee and PTM reminders and capture the reply", "Hand over to a staff member when the parent asks"],
    architecture: ["Agents, fields, outcomes and knowledge are channel-agnostic, so one agent definition can serve calls and chat.", "Conversations, transcripts and extracted results already use one common model keyed by channel.", "The ChannelAdapter interface is shared with calling; a WhatsApp Business provider plugs in beside the voice providers.", "Usage is metered per conversation through the same wallet and rate cards."] },
  { slug: "gbp", name: "Google Business Profile Agents", blurb: "Reply to reviews and publish posts, with approval.", launched: false, href: "/products/gbp",
    pitch: "Keep your Google listing active without a person watching it all day.",
    examples: ["Draft and post polite replies to new reviews for your approval", "Turn every review into a result: rating, topic, sentiment and who needs a call back", "Publish weekly posts about admissions, events and offers"],
    architecture: ["Reviews arrive through the same conversation model, one record per review (Google retired its Q&A API in November 2025).", "Per-branch scoping already exists, so each branch can have its own listing and agent.", "Approval-before-publish fits the existing audit log and role checks (viewer, agent manager, tenant admin).", "Metered per conversation through the shared wallet."] },
  { slug: "workflows", name: "AI Workflows", blurb: "Multi-step automations connecting agents and actions.", launched: false, href: "/products/workflows",
    pitch: "Connect agents and actions: when a call ends a certain way, do the next thing automatically.",
    examples: ["If a parent promises to pay, send a payment link on WhatsApp the next morning", "If a call is not answered twice, notify the front desk", "Push results to your own system through a webhook"],
    architecture: ["Workflow, version and run tables already exist in the schema (definitions are versioned JSON).", "Triggers are the events we already emit (conversation.completed, campaign.completed) and send to webhooks.", "Actions reuse the same agent, contact and campaign services, so permissions and the calling window still apply.", "Runs are idempotent and logged, using the same queue as campaigns."] },
] as const;

export const productBySlug = (slug: string): ProductTile | undefined => PRODUCT_TILES.find(p => p.slug === slug);
export const COMING_SOON_SLUGS = PRODUCT_TILES.filter(p => !p.launched).map(p => p.slug);

/** Onboarding checklist (home). `done` is computed from real counts, never stored. */
export const ONBOARDING_STEPS = [
  { key: "agent", title: "Create an agent", hint: "Start from a ready-made template for your business.", href: "/agents/new", cta: "Create agent" },
  { key: "contacts", title: "Import contacts", hint: "Upload a CSV or Excel file. Numbers on the do-not-call list are skipped.", href: "/contacts/import", cta: "Import contacts" },
  { key: "campaign", title: "Run a campaign", hint: "Pick an agent and a list, then start calling inside the 9 am to 9 pm window.", href: "/campaigns/new", cta: "New campaign" },
  { key: "dashboard", title: "View your dashboard", hint: "See calls, outcomes and what people told your agent.", href: "/dashboards", cta: "Open dashboards" },
] as const;
