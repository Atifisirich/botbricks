/**
 * Branch-level access, shared by every module. A member whose memberships.branch_ids is non-empty may only see and change
 * records whose branch_id is in that set; an empty set means "all branches". Records with no branch (NULL) are tenant-wide:
 * restricted members do not see them (except dashboards, whose DATA is filtered server-side instead).
 *
 * `BranchIds` always comes from the session (Session.branchIds), never from request input.
 */
export type BranchIds = readonly string[] | undefined;

export const isRestricted = (b: BranchIds): b is readonly string[] => !!b && b.length > 0;

/** May this member touch a record that sits in `branchId`? */
export function branchAllowed(b: BranchIds, branchId: string | null | undefined): boolean {
  if (!isRestricted(b)) return true;
  return !!branchId && b.includes(branchId);
}

/**
 * SQL condition for `expr` (a branch id column/expression) pushing the allowed ids as ONE parameter. Returns "true" for unrestricted members.
 * `params` is the caller's positional parameter array (mutated); `$n` numbering follows its length.
 */
export function branchCond(b: BranchIds, expr: string, params: unknown[]): string {
  if (!isRestricted(b)) return "true";
  params.push([...b]);
  return `${expr} = any($${params.length}::uuid[])`;
}

/**
 * Decide which branch a NEW record gets. Unrestricted members: whatever they asked for (or none). Restricted members: must be inside their set;
 * with exactly one branch it is chosen for them, with several they must choose. Returns the id or an error message for the caller to throw.
 */
export function chooseBranch(b: BranchIds, requested: string | null | undefined): { branchId: string | null } | { error: string } {
  if (!isRestricted(b)) return { branchId: requested || null };
  if (requested) return b.includes(requested) ? { branchId: requested } : { error: "You do not have access to that branch." };
  if (b.length === 1) return { branchId: b[0]! };
  return { error: "Choose which of your branches this belongs to." };
}

/** The branches a member may pick from: all the tenant's branches, or only their own. */
export async function allowedBranches(db: { query: (sql: string, p?: unknown[]) => Promise<{ rows: any[] }> }, tenantId: string, b: BranchIds): Promise<{ id: string; name: string }[]> {
  const params: unknown[] = [tenantId];
  const cond = branchCond(b, "id", params);
  return (await db.query(`select id, name from branches where tenant_id = $1 and ${cond} order by name`, params)).rows;
}
