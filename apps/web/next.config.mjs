/** Baseline browser hardening for every route (clickjacking of server-action forms, MIME sniffing, referrer leaks of invite/share tokens). */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The microphone only for the site's own pages: "Talk to the agent" in the builder needs it. Nothing embedded can ask.
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
];

/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ["@botbricks/config", "@botbricks/core", "@botbricks/channels", "@botbricks/billing", "@botbricks/dashboards", "@botbricks/jobs", "@botbricks/pdf-text", "@botbricks/workflows"],
  poweredByHeader: false,
  // Document uploads go through server actions, which stop at 1 MB unless raised. Vercel itself stops at 4.5 MB.
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  async headers() { return [{ source: "/:path*", headers: securityHeaders }]; },
};
