/** Product tiles on the home screen. `launched` mirrors the products table (spec §12: others show "Coming soon"). */
export const PRODUCT_TILES = [
  { slug: "calling", name: "Calling Agents", blurb: "AI voice calls, outbound and inbound.", launched: true, href: "/agents" },
  { slug: "whatsapp", name: "WhatsApp Agents", blurb: "AI chat on WhatsApp Business.", launched: false, href: "#" },
  { slug: "gbp", name: "Google Business Profile Agents", blurb: "Reply to reviews, answer Q&A, publish posts.", launched: false, href: "#" },
  { slug: "workflows", name: "AI Workflows", blurb: "Multi-step automations connecting agents and actions.", launched: false, href: "#" },
] as const;
export const ONBOARDING_STEPS = ["Select business category", "Add business details", "Choose a Calling Agent pack", "Top up wallet", "Create first agent from a template", "Test call", "Upload contacts", "Launch first campaign", "Customize your dashboard"];
