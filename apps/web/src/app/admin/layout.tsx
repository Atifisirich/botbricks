import type { ReactNode } from "react";
import { requirePlatformAdminSession } from "@/lib/session";
import AdminTabs from "@/components/AdminTabs";

/** Every /admin page (including finance) is super-admin only. They sit under Money, Settings or Businesses in the menu. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requirePlatformAdminSession();
  return (
    <div>
      <AdminTabs />
      {children}
    </div>
  );
}
