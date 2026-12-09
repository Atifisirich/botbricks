/** Designing an agent's dashboard. A change is kept as a draft, shown on the test dashboard, and goes live with the agent or when the owner publishes it. */
import { UserError, audit, isUuid, type Ctx, type Db, type Q } from "@/lib/campaigns/common";
import { readBoard, type Board } from "./board";

export interface Design { draft: Board; live: Board; changed: boolean }

export async function getDesign(q: Q, tenantId: string, agentId: string): Promise<Design> {
  const r = (await q.query("select board, board_draft from agents where id=$1 and tenant_id=$2", [agentId, tenantId])).rows[0];
  if (!r) throw new UserError("That agent was not found.");
  const live = readBoard(r.board);
  return { live, draft: readBoard(r.board_draft ?? r.board), changed: r.board_draft != null && JSON.stringify(readBoard(r.board_draft)) !== JSON.stringify(live) };
}

export async function saveDesign(db: Db, ctx: Ctx, agentId: string, raw: string): Promise<void> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new UserError("The dashboard did not save. Please try again."); }
  const board = readBoard(parsed);
  const r = isUuid(agentId) ? await db.query("update agents set board_draft=$3 where id=$1 and tenant_id=$2", [agentId, ctx.tenantId, JSON.stringify(board)]) : { rowCount: 0 };
  if (!r.rowCount) throw new UserError("That agent was not found.");
  await audit(db, ctx, "agent.dashboard_draft", "agent", agentId, {});
}

/** The owner puts the draft in front of the business's real results. */
export async function publishDesign(db: Db, ctx: Ctx, agentId: string): Promise<void> {
  const r = isUuid(agentId) ? await db.query("update agents set board=coalesce(board_draft, board), board_draft=null where id=$1 and tenant_id=$2", [agentId, ctx.tenantId]) : { rowCount: 0 };
  if (!r.rowCount) throw new UserError("That agent was not found.");
  await audit(db, ctx, "agent.dashboard_publish", "agent", agentId, {});
}

/**
 * The AI writes a goal and a few answers to chart. The designer is what the dashboard really follows, so carry them across:
 * the goal, and the charts (keeping the title and ranges of a chart that stays).
 */
export async function syncPlan(q: Q, tenantId: string, agentId: string, plan: { goal: string; breakdowns: string[] }, names: Record<string, string>): Promise<void> {
  const r = (await q.query("select board, board_draft from agents where id=$1 and tenant_id=$2", [agentId, tenantId])).rows[0];
  if (!r) return;
  const board = readBoard(r.board_draft ?? r.board);
  const kept = new Map(board.splits.map(s => [s.key, s]));
  const splits = plan.breakdowns.filter(k => names[k]).slice(0, 4).map(k => kept.get(k) ?? { key: k, label: names[k]! });
  await q.query("update agents set board_draft=$3 where id=$1 and tenant_id=$2", [agentId, tenantId, JSON.stringify({ ...board, goal: plan.goal || board.goal, splits })]);
}

/** A sensible first dashboard from what the agent already notes, for the designer's "Suggest" button. */
export function suggestBoard(outcomes: string[], isClosed: (o: string) => boolean, fields: { key: string; label: string; type: string }[], goal?: string): Board {
  const open = outcomes.filter(o => !isClosed(o));
  const choice = fields.filter(f => f.type === "choice").slice(0, 2);
  return { goal, row: fields.slice(0, 4).map(f => f.key), marks: [], order: open, labels: {}, notes: {}, splits: choice.map(f => ({ key: f.key, label: f.label })), due: {} };
}
