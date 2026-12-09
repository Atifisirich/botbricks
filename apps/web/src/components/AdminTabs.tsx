"use client";
import { usePathname } from "next/navigation";
import { MONEY_TABS, SETTING_TABS } from "@/lib/admin-tabs";
import Tabs from "./Tabs";

/** Money pages and settings pages each get one row of tabs, so the menu stays short. */
export default function AdminTabs() {
  const path = usePathname() ?? "";
  const group = [MONEY_TABS, SETTING_TABS].find(g => g.some(([href]) => path === href || path.startsWith(href + "/")));
  if (!group) return null;
  return <div className="px-4 pt-3 sm:px-8"><Tabs tabs={group} current={group.find(([href]) => path === href || path.startsWith(href + "/"))![0]} label="Pages in this section" /></div>;
}
