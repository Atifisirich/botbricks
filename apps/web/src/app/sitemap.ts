import type { MetadataRoute } from "next";

const site = (process.env.APP_BASE_URL ?? "https://botbricks.vercel.app").replace(/\/$/, "");

/** Public pages only. Everything else needs a sign-in, so search engines have nothing to read there. */
export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/signup", "/legal/privacy", "/legal/terms", "/legal/consent", "/legal/refunds", "/contact"].map((path) => ({ url: `${site}${path || "/"}` }));
}
