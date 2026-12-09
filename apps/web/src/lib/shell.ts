import { pool } from "@/lib/db";
import { getSession, type Role } from "@/lib/session";
import { whatsappAvailable, workflowsFeatureOn } from "@botbricks/jobs";
import { gbpAccess } from "@/lib/gbp";

/** What the global shell (sidebar + top bar) needs. null => no usable session (login pages, misconfigured env): render without the shell. */
export interface ShellContext { tenantName: string; role: Role; isPlatformAdmin: boolean; walletPaise: number | null;
  /** Platform owner or teammate: sees the Studio and the building screens. */ isTeam?: boolean;
  /** A teammate (not the owner) working inside a business: no money, people or keys. */ teamInside?: boolean;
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
    const teamInside = s.isTeam && !s.isPlatformAdmin && !!s.impersonation;
    // A business sees WhatsApp and Workflows only once our team has set one up for it.
    const mine = s.isTeam ? null : (await pool.query(`select
        exists (select 1 from whatsapp_agents where tenant_id=$1 and enabled) as whatsapp,
        exists (select 1 from reviews where tenant_id=$1 and workflow_id is not null) as workflows`, [s.tenantId])).rows[0];
    return { tenantName: row?.name ?? "Your business", role: s.role, isPlatformAdmin: s.isPlatformAdmin, isTeam: s.isTeam, teamInside,
      walletPaise: teamInside || row?.balance_paise == null ? null : Number(row.balance_paise),
      whatsapp: whatsapp && (!mine || mine.whatsapp), gbpEnabled: gbp.ok, workflowsOn: workflowsOn && (!mine || mine.workflows) };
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
/** The building desk, first in the team's menu. */
export const STUDIO_NAV: NavItem = { href: "/studio", label: "Studio", icon: "flow" };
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
