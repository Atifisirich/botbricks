import type { Pool } from "pg";

export interface HomeData {
  tenantName: string; categoryName: string | null;
  wallet: { balancePaise: number; lowThresholdPaise: number } | null;
  counts: { agents: number; contacts: number; campaigns: number; dashboards: number; calls: number };
  activeCampaigns: { id: string; name: string; status: string; agentName: string; total: number; done: number }[];
  recentResults: { id: string; at: Date; agentName: string; contactName: string | null; outcome: string | null; status: string; summary: string | null }[];
  homeDashboardId: string | null;
}

/** Everything the home page shows, in one round trip per concern. Always scoped by tenant_id. */
export async function loadHome(db: Pick<Pool, "query">, tenantId: string): Promise<HomeData> {
  const [t, w, c, camps, recent, dash] = await Promise.all([
    db.query("select t.name, bc.name as category from tenants t left join business_categories bc on bc.id=t.category_id where t.id=$1", [tenantId]),
    db.query("select balance_paise, low_threshold_paise from wallets where tenant_id=$1", [tenantId]),
    db.query(`select
        (select count(*)::int from agents where tenant_id=$1 and status<>'archived') as agents,
        (select count(*)::int from contacts where tenant_id=$1) as contacts,
        (select count(*)::int from campaigns where tenant_id=$1 and not is_test) as campaigns,
        (select count(*)::int from dashboards where tenant_id=$1) as dashboards,
        (select count(*)::int from conversations v where tenant_id=$1 and not exists (select 1 from campaigns t where t.id=v.campaign_id and t.is_test)) as calls`, [tenantId]),
    db.query(`select c.id, c.name, c.status, a.name as agent_name,
        count(cc.id)::int as total, count(cc.id) filter (where cc.status in ('done','skipped_dnc'))::int as done
      from campaigns c join agents a on a.id=c.agent_id left join campaign_contacts cc on cc.campaign_id=c.id
      where c.tenant_id=$1 and not c.is_test and c.status in ('running','paused','scheduled') group by c.id, a.name order by c.created_at desc limit 5`, [tenantId]),
    db.query(`select v.id, coalesce(v.started_at, v.created_at) as at, a.name as agent_name, ct.name as contact_name, v.outcome, v.status::text as status, v.summary
      from conversations v join agents a on a.id=v.agent_id left join contacts ct on ct.id=v.contact_id
      where v.tenant_id=$1 and v.status in ('completed','no_answer','busy','voicemail','failed')
        and not exists (select 1 from campaigns t where t.id=v.campaign_id and t.is_test) order by coalesce(v.started_at, v.created_at) desc limit 6`, [tenantId]),
    db.query("select id from dashboards where tenant_id=$1 order by is_home desc, created_at limit 1", [tenantId]),
  ]);
  const trow = t.rows[0], wrow = w.rows[0], cnt = c.rows[0];
  return {
    tenantName: trow?.name ?? "Your business", categoryName: trow?.category ?? null,
    wallet: wrow ? { balancePaise: Number(wrow.balance_paise), lowThresholdPaise: Number(wrow.low_threshold_paise) } : null,
    counts: { agents: cnt.agents, contacts: cnt.contacts, campaigns: cnt.campaigns, dashboards: cnt.dashboards, calls: cnt.calls },
    activeCampaigns: camps.rows.map(r => ({ id: r.id, name: r.name, status: r.status, agentName: r.agent_name, total: r.total, done: r.done })),
    recentResults: recent.rows.map(r => ({ id: r.id, at: new Date(r.at), agentName: r.agent_name, contactName: r.contact_name, outcome: r.outcome, status: r.status, summary: r.summary })),
    homeDashboardId: dash.rows[0]?.id ?? null,
  };
}

/** Checklist completion is derived from real data so it can never drift. */
export function checklist(counts: HomeData["counts"]): Record<string, boolean> {
  return { agent: counts.agents > 0, contacts: counts.contacts > 0, campaign: counts.campaigns > 0, dashboard: counts.dashboards > 0 && counts.calls > 0 };
}
