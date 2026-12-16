/** The tabs on a business's page. Money and setup are the owner's. */
export function businessTabs(id: string, owner: boolean): (readonly [string, string])[] {
  const base = `/studio/businesses/${id}`;
  return [[base, "Overview"], [`${base}?tab=agents`, "Agents"], [`${base}?tab=tests`, "Test usage"],
    ...(owner ? [[`/admin/tenants/${id}?tab=wallet`, "Wallet and plan"] as const, [`${base}/invoices`, "Invoices"] as const, [`/admin/tenants/${id}?tab=setup`, "Setup"] as const] : []),
    [`${base}?tab=people`, "People"]];
}
