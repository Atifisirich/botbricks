import type { MetadataRoute } from "next";

const site = (process.env.APP_BASE_URL ?? "https://botbricks.vercel.app").replace(/\/$/, "");

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/admin", "/auth/", "/invite", "/reset-password"] },
    sitemap: `${site}/sitemap.xml`,
  };
}
