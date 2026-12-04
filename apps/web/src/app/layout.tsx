import "./globals.css";
import type { ReactNode } from "react";
import { BRAND } from "@botbricks/config";
import ImpersonationBanner from "@/components/auth/ImpersonationBanner";
export const metadata = { title: `${BRAND.name} – ${BRAND.tagline}` };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><ImpersonationBanner />{children}</body></html>;
}
