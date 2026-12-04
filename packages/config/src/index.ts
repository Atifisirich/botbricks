/** Single place for product name + tagline (spec §1). */
export const BRAND = {
  name: "BotBricks",
  tagline: "Build AI agents for your business, brick by brick.",
} as const;

export const PLATFORM = {
  currency: "INR",
  timezone: "Asia/Kolkata",
  gstRate: 0.18,
  /** Hard outbound calling window, IST (spec §10). */
  hardWindow: { startHour: 9, endHour: 21 },
  pulseSeconds: 60,
  minPerMinuteFloorInr: 5,
  defaultPerMinuteRateInr: 7,
} as const;
