/** Single place for product name + tagline (spec §1). */
export const BRAND = {
  name: "BotBricks",
  tagline: "Build AI agents for your business, brick by brick.",
} as const;

/** The company that sells the product: shown on the public pages and required by the payment gateway. */
export const COMPANY = {
  legalName: "ARKHAN Group Private Limited",
  cin: "U47912TS2026PTC217525",
  address: "Plot No. 802 & 803, 5th Floor, Nexus Business Centre, Ayyappa Society, Madhapur, Hyderabad 500081",
  phone: "+91 63056 55342",
  email: "info@edcruiter.com",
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
