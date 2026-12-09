/** Which owner pages sit together. Kept free of server code so the browser can use it. */
export const MONEY_TABS = [["/admin/finance", "Revenue"], ["/admin/costs", "Call costs"], ["/admin/catalog", "Packs and prices"], ["/admin/settings", "Invoice details"]] as const;
export const SETTING_TABS = [["/studio/settings", "Your team"], ["/admin/providers", "Voices"], ["/admin/categories", "Templates"], ["/admin/dnc", "Do not call"], ["/admin/audit", "Activity history"]] as const;
