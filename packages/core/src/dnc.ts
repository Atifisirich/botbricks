export function filterDnc<T extends { phone: string }>(contacts: T[], tenantDnc: Set<string>, globalDnc: Set<string>) {
  const allowed: T[] = [], blocked: T[] = [];
  for (const c of contacts) (tenantDnc.has(c.phone) || globalDnc.has(c.phone) ? blocked : allowed).push(c);
  return { allowed, blocked };
}
