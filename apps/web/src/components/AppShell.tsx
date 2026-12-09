import type { ReactNode } from "react";
import { BRAND } from "@botbricks/config";
import { formatInr } from "@botbricks/billing";
import { PRODUCT_TILES } from "@/lib/products";
import { ADMIN_NAV, GBP_NAV, MAIN_NAV, SETTINGS_NAV, STUDIO_NAV, WHATSAPP_NAV, WORKFLOWS_NAV, getShellContext, type NavItem } from "@/lib/shell";
import Nav from "./Nav";

/** WhatsApp and Workflows sit right after Campaigns when they are switched on for the tenant. */
const afterCampaigns = (nav: NavItem[], extra: NavItem[]) => nav.flatMap(n => n.href === "/campaigns" ? [n, ...extra] : [n]);

const ROLE_LABEL = { tenant_admin: "Admin", agent_manager: "Manager", viewer: "Viewer (read-only)" } as const;

/** Global shell. Without a session (login, sign-up, misconfigured env) the page renders on its own, full width. */
export default async function AppShell({ children }: { children: ReactNode }) {
  const ctx = await getShellContext();
  if (!ctx) return <div id="content" tabIndex={-1} className="outline-none">{children}</div>;
  const main = [...afterCampaigns(MAIN_NAV, [...(ctx.whatsapp ? [WHATSAPP_NAV] : []), ...(ctx.workflowsOn ? [WORKFLOWS_NAV] : [])]), ...(ctx.gbpEnabled ? GBP_NAV : [])]
    .map(n => n.href === "/agents" && !ctx.isTeam ? { ...n, label: "My agents" } : n)
    .filter(n => !(ctx.teamInside && n.href === "/billing"));
  return (
    <Nav brandName={BRAND.name} tenantName={ctx.tenantName} roleLabel={ctx.teamInside ? "Team member" : ROLE_LABEL[ctx.role]} walletLabel={ctx.walletPaise == null ? null : formatInr(ctx.walletPaise)}
      main={ctx.isTeam ? [STUDIO_NAV, ...main] : main} settings={ctx.teamInside ? [] : SETTINGS_NAV} admin={ctx.isPlatformAdmin ? ADMIN_NAV : []}
      products={!ctx.isTeam ? [] : PRODUCT_TILES.map(p => ctx.whatsapp && p.slug === "whatsapp" ? { slug: p.slug, name: p.name, launched: true, href: WHATSAPP_NAV.href }
        : ctx.gbpEnabled && p.slug === "gbp" ? { slug: p.slug, name: p.name, launched: true, href: "/gbp/reviews" }
        : ctx.workflowsOn && p.slug === "workflows" ? { slug: p.slug, name: p.name, launched: true, href: WORKFLOWS_NAV.href }
        : { slug: p.slug, name: p.name, launched: p.launched, href: p.href })}>
      <div id="content" tabIndex={-1} className="outline-none">{children}</div>
    </Nav>
  );
}
