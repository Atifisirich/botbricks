import type { Queryable } from "./db";

/** Platform-owned billing settings (platform_settings.key='billing'). No secrets live here. */
export interface BillingSettings {
  businessName: string; address: string; gstin: string; stateCode: string; stateName: string;
  sacCode: string; gstRatePct: number; graceDays: number; reminderDays: number[];
  topupMinPaise: number; topupMaxPaise: number; topupPresetsPaise: number[]; supportEmail: string;
}
export const DEFAULT_SETTINGS: BillingSettings = {
  businessName: "BotBricks", address: "", gstin: "", stateCode: "36", stateName: "Telangana", sacCode: "998314", gstRatePct: 18,
  graceDays: 15, reminderDays: [30, 15, 7], topupMinPaise: 10000, topupMaxPaise: 10_000_000, topupPresetsPaise: [50000, 100000, 250000, 500000], supportEmail: "",
};

export function parseSettings(v: Record<string, any> | null | undefined): BillingSettings {
  const d = DEFAULT_SETTINGS; const x = v ?? {};
  const nums = (a: unknown, f: number[]) => (Array.isArray(a) && a.length ? a.map(Number).filter(n => Number.isFinite(n)) : f);
  return {
    businessName: String(x.business_name ?? d.businessName), address: String(x.address ?? d.address), gstin: String(x.gstin ?? d.gstin),
    stateCode: String(x.state_code ?? d.stateCode), stateName: String(x.state_name ?? d.stateName), sacCode: String(x.sac_code ?? d.sacCode),
    gstRatePct: Number(x.gst_rate_pct ?? d.gstRatePct), graceDays: Number(x.grace_days ?? d.graceDays),
    reminderDays: nums(x.reminder_days, d.reminderDays).sort((a, b) => b - a),
    topupMinPaise: Number(x.topup_min_paise ?? d.topupMinPaise), topupMaxPaise: Number(x.topup_max_paise ?? d.topupMaxPaise),
    topupPresetsPaise: nums(x.topup_presets_paise, d.topupPresetsPaise), supportEmail: String(x.support_email ?? d.supportEmail),
  };
}

export async function loadSettings(q: Queryable): Promise<BillingSettings> {
  const r = await q.query("select value from platform_settings where key='billing'");
  return parseSettings(r.rows[0]?.value);
}
