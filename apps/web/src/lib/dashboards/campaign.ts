import { istDateString, starterFromFields, type WidgetSpec } from "@botbricks/dashboards";
import type { WidgetConfig } from "@botbricks/core";
import { loadWidgetData, type WidgetData } from "./service";
import { getDashboard, listDashboards, type Db } from "./store";
import type { BranchIds } from "../auth/branch";

/**
 * Every campaign has a dashboard of its own, made when it is opened: nothing to create or keep in step.
 * The charts are those of the agent's dashboard (or the standard ones built from what the agent collects),
 * with every number limited to this campaign, from the day it was made until today.
 * The caller has already checked that the member may see the campaign.
 */
export interface CampaignForDashboard { id: string; agent_id: string; agent_name: string; created_at: Date | string }
export interface CampaignWidget { id: string; config: WidgetConfig; layout: WidgetSpec["layout"]; data: WidgetData }

// The wallet is for the whole business, so it has no place on one campaign's page.
const NOT_PER_CAMPAIGN = new Set<WidgetConfig["type"]>(["wallet_meter"]);

async function charts(db: Db, tenantId: string, c: CampaignForDashboard, branchIds?: BranchIds): Promise<WidgetSpec[]> {
  for (const d of (await listDashboards(db, tenantId, branchIds)).filter(x => x.agent_id === c.agent_id)) {
    const found = await getDashboard(db, tenantId, d.id, branchIds);
    if (found?.widgets.length) return found.widgets.map(w => ({ config: w.config, layout: w.layout }));
  }
  const fields = (await db.query("select key, label, type, options from collect_fields where tenant_id=$1 and agent_id=$2 order by sort_order", [tenantId, c.agent_id])).rows;
  return starterFromFields({ id: c.agent_id, name: c.agent_name, fields: fields as never });
}

export async function campaignDashboard(db: Db, tenantId: string, c: CampaignForDashboard, branchIds?: BranchIds, now = new Date()): Promise<CampaignWidget[]> {
  const earliest = new Date(now.getTime() - 365 * 86_400_000), made = new Date(c.created_at);
  const dateRange = { preset: "custom" as const, from: istDateString(made > earliest ? made : earliest), to: istDateString(now) };
  const widgets = (await charts(db, tenantId, c, branchIds))
    .filter(s => !NOT_PER_CAMPAIGN.has(s.config.type))
    .sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x)
    .map((s, i) => ({
      id: `c${i}`, layout: { ...s.layout, i: `c${i}` },
      // "this week" and "(30 days)" would be wrong here: the page covers the whole campaign.
      config: { ...s.config, title: s.config.title.replace(/\s*(this week|\((7|30) days\))/i, ""), source: { kind: "campaign" as const, id: c.id }, dateRange },
    }));
  const data = await loadWidgetData(db, tenantId, widgets, { agentId: c.agent_id }, branchIds);
  return widgets.map(w => ({ ...w, data: data[w.id] ?? { error: "No data" } }));
}
