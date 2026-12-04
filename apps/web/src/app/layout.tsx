import "./globals.css";
import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { BRAND } from "@botbricks/config";
import ImpersonationBanner from "@/components/auth/ImpersonationBanner";
import AppShell from "@/components/AppShell";

export const metadata: Metadata = { title: { default: `${BRAND.name} – ${BRAND.tagline}`, template: `%s – ${BRAND.name}` }, description: BRAND.tagline };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-brand">Skip to content</a>
        <ImpersonationBanner />
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
