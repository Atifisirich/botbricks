import Link from "next/link";

/** A row of page tabs that are real links. */
export default function Tabs({ tabs, current, label }: { tabs: readonly (readonly [href: string, text: string])[]; current: string; label: string }) {
  return (
    <nav aria-label={label} className="overflow-x-auto border-b border-slate-200">
      <ul className="flex min-w-max gap-1">
        {tabs.map(([href, text]) => (
          <li key={href}><Link href={href} aria-current={href === current ? "page" : undefined}
            className={`-mb-px block border-b-2 px-3 py-2.5 text-sm font-semibold ${href === current ? "border-brand text-brand" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{text}</Link></li>))}
      </ul>
    </nav>
  );
}
