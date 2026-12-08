import { pool } from "@/lib/db";
import { getSession, type Role } from "@/lib/session";
import { whatsappAvailable, workflowsFeatureOn } from "@botbricks/jobs";
import { gbpAccess } from "@/lib/gbp";

/** What the global shell (sidebar + top bar) needs. null => no usable session (login pages, misconfigured env): render without the shell. */
export interface ShellContext { tenantName: string; role: Role; isPlatformAdmin: boolean; walletPaise: number | null;
  /** WhatsApp Agents on for this tenant (product launched or WHATSAPP_ENABLED=on, plus entitlement). */ whatsapp?: boolean;
  /** Google Business Profile usable (launched or GBP_ENABLED=on, and entitled). */ gbpEnabled?: boolean;
  /** AI Workflows switched on (products.launched or WORKFLOWS_ENABLED=on). */ workflowsOn?: boolean }

/**
 * The shell must never take a page down: any failure (no session yet, DB down) just hides the navigation.
 * Pages still call getSession() themselves and surface their own errors.
 */
export async function getShellContext(): Promise<ShellContext | null> {
  try {
    const s = await getSession();
    const r = await pool.query("select t.name, w.balance_paise from tenants t left join wallets w on w.tenant_id=t.id where t.id=$1", [s.tenantId]);
    const row = r.rows[0];
    const [whatsapp, gbp, workflowsOn] = await Promise.all([
      whatsappAvailable(pool, s.tenantId).catch(() => false),
      gbpAccess(s.tenantId).catch(() => ({ ok: false })),
      workflowsFeatureOn(pool).catch(() => false),
    ]);
    return { tenantName: row?.name ?? "Your business", role: s.role, isPlatformAdmin: s.isPlatformAdmin, walletPaise: row?.balance_paise == null ? null : Number(row.balance_paise), whatsapp, gbpEnabled: gbp.ok, workflowsOn };
  } catch { return null; }
}

export interface NavItem { href: string; label: string; icon: string; adminOnly?: boolean }
export const MAIN_NAV: NavItem[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/agents", label: "Agents", icon: "agent" },
  { href: "/contacts", label: "Contacts", icon: "contacts" },
  { href: "/campaigns", label: "Campaigns", icon: "campaign" },
  { href: "/results", label: "Results", icon: "results" },
  { href: "/dashboards", label: "Dashboards", icon: "dashboard" },
  { href: "/billing", label: "Billing", icon: "billing" },
];
/** Shown after "Campaigns" only when WhatsApp Agents is available to the tenant. */
export const WHATSAPP_NAV: NavItem = { href: "/whatsapp", label: "WhatsApp", icon: "chat" };
/** Shown after Campaigns only while AI Workflows is switched on. */
export const WORKFLOWS_NAV: NavItem = { href: "/workflows", label: "Workflows", icon: "flow" };
/** Shown only when Google Business Profile is enabled for the tenant (see ShellContext.gbpEnabled). */
export const GBP_NAV: NavItem[] = [
  { href: "/gbp/reviews", label: "Google reviews", icon: "results" },
  { href: "/gbp/posts", label: "Google posts", icon: "campaign" },
];
export const SETTINGS_NAV: NavItem[] = [
  { href: "/settings/integrations", label: "Integrations", icon: "plug" },
  { href: "/data-privacy", label: "Data and privacy", icon: "shield" },
];
export const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "Control room", icon: "admin" },
  { href: "/admin/tenants", label: "Businesses", icon: "building" },
  { href: "/admin/costs", label: "Call costs", icon: "billing" },
  { href: "/admin/finance", label: "Revenue", icon: "trend" },
  { href: "/admin/catalog", label: "Packs and prices", icon: "tag" },
  { href: "/admin/providers", label: "Voice providers", icon: "server" },
  { href: "/admin/categories", label: "Templates", icon: "dashboard" },
  { href: "/admin/dnc", label: "Global DNC", icon: "ban" },
  { href: "/admin/audit", label: "Audit log", icon: "results" },
  { href: "/admin/settings", label: "Invoice details", icon: "billing" },
];
