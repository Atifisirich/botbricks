import type { ReactNode } from "react";
import { BRAND } from "@botbricks/config";
import { formatInr } from "@botbricks/billing";
import { PRODUCT_TILES } from "@/lib/products";
import { ADMIN_NAV, GBP_NAV, MAIN_NAV, SETTINGS_NAV, getShellContext } from "@/lib/shell";
import Nav from "./Nav";

const ROLE_LABEL = { tenant_admin: "Tenant admin", agent_manager: "Agent manager", viewer: "Viewer (read-only)" } as const;

/** Global shell. Without a session (login, sign-up, misconfigured env) the page renders on its own, full width. */
export default async function AppShell({ children }: { children: ReactNode }) {
  const ctx = await getShellContext();
  if (!ctx) return <div id="content" tabIndex={-1} className="outline-none">{children}</div>;
  return (
    <Nav brandName={BRAND.name} tenantName={ctx.tenantName} roleLabel={ROLE_LABEL[ctx.role]} walletLabel={ctx.walletPaise == null ? null : formatInr(ctx.walletPaise)}
      main={ctx.gbpEnabled ? [...MAIN_NAV, ...GBP_NAV] : MAIN_NAV} settings={SETTINGS_NAV} admin={ctx.isPlatformAdmin ? ADMIN_NAV : []}
      products={PRODUCT_TILES.map(p => p.slug === "gbp" && ctx.gbpEnabled ? { slug: p.slug, name: p.name, launched: true, href: "/gbp/reviews" } : { slug: p.slug, name: p.name, launched: p.launched, href: p.href })}>
      <div id="content" tabIndex={-1} className="outline-none">{children}</div>
    </Nav>
  );
}
