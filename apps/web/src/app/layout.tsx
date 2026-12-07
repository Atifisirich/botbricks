import "./globals.css";
import { Suspense, type ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { DM_Mono, Funnel_Display, Funnel_Sans } from "next/font/google";
import { BRAND } from "@botbricks/config";
import ImpersonationBanner from "@/components/auth/ImpersonationBanner";
import AppShell from "@/components/AppShell";
import PendingFeedback from "@/components/PendingFeedback";
import { THEME_SCRIPT } from "@/components/brand/ThemeToggle";

// Funnel Display for headings, Funnel Sans for text, DM Mono for figures and timestamps.
const body = Funnel_Sans({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const display = Funnel_Display({ subsets: ["latin"], variable: "--font-display", weight: ["400", "500", "600", "700"], display: "swap" });
const mono = DM_Mono({ subsets: ["latin"], variable: "--font-mono", weight: ["400", "500"], display: "swap" });

const site = (process.env.APP_BASE_URL ?? "https://botbricks.vercel.app").replace(/\/$/, "");
export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: `${BRAND.name}: AI calling agents for your business`, template: `%s – ${BRAND.name}` },
  description: "AI agents that call your customers, speak their language, and fill your sheets with results. Built for Indian businesses, brick by brick.",
  openGraph: { title: `${BRAND.name}: AI calling agents for your business`, description: BRAND.tagline, siteName: BRAND.name, type: "website" },
  // Search Console ownership check: set GOOGLE_SITE_VERIFICATION to the code Google gives.
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#0A0F1E" }, { color: "#F6F7FB" }] };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable} ${mono.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body>
        <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-[84px] focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-brand focus:shadow-lift">Skip to content</a>
        <ImpersonationBanner />
        <AppShell>{children}</AppShell>
        <Suspense fallback={null}><PendingFeedback /></Suspense>
      </body>
    </html>
  );
}
