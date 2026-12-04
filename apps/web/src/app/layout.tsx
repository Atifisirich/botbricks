import "./globals.css";
import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { BRAND } from "@botbricks/config";
import ImpersonationBanner from "@/components/auth/ImpersonationBanner";
import AppShell from "@/components/AppShell";
import { THEME_SCRIPT } from "@/components/brand/ThemeToggle";

const body = Inter({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const display = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-display", weight: ["500", "600", "700", "800"], display: "swap" });

const site = (process.env.APP_BASE_URL ?? "https://botbricks.vercel.app").replace(/\/$/, "");
export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: `${BRAND.name}: AI calling agents for your business`, template: `%s – ${BRAND.name}` },
  description: "AI agents that call your customers, speak their language, and fill your sheets with results. Built for Indian businesses, brick by brick.",
  openGraph: { title: `${BRAND.name}: AI calling agents for your business`, description: BRAND.tagline, siteName: BRAND.name, type: "website" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#0A0F1E" }, { color: "#F6F7FB" }] };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body>
        <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-brand">Skip to content</a>
        <ImpersonationBanner />
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
