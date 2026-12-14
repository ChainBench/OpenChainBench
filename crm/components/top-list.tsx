import Link from "next/link";
import { fmtInt } from "@/components/ui";

export type TopRow = { key: string; label: string; hint?: string; value: number; aside: React.ReactNode };
export type ListTab = { label: string; href: string; current: boolean };

export function TopList({
  title,
  tabs,
  note,
  columns,
  rows,
  footer,
  more,
  empty,
}: {
  title: string;
  tabs?: ListTab[];
  note?: string;
  columns: [string, string, string];
  rows: TopRow[];
  footer?: string;
  more?: string;
  empty: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="panel flex flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pb-2 pt-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {tabs ? (
          <nav className="flex gap-3 text-xs" style={{ color: "var(--muted)" }}>
            {tabs.map((t) => (
              <Link key={t.label} href={t.href} aria-current={t.current ? "true" : undefined} className={t.current ? "underline underline-offset-4" : "hover:underline"} style={t.current ? { color: "var(--ink)" } : undefined} scroll={false}>
                {t.label}
              </Link>
            ))}
          </nav>
        ) : (
          note && (
            <span className="text-xs" style={{ color: "var(--muted)" }}>
              {note}
            </span>
          )
        )}
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs" style={{ color: "var(--faint)" }}>
          {empty}
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs" style={{ color: "var(--faint)" }}>
              <th className="px-4 pb-1 text-left font-normal">{columns[0]}</th>
              <th className="w-20 pb-1 text-right font-normal">{columns[1]}</th>
              <th className="w-20 px-4 pb-1 text-right font-normal">{columns[2]}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="hover:bg-[var(--panel-2)]">
                <td className="max-w-0 py-1 pl-3">
                  <div className="bar-row truncate px-1.5 leading-6" title={r.hint ? `${r.label} · ${r.hint}` : r.label}>
                    <span className="bar" style={{ width: `${(r.value / max) * 100}%` }} />
                    <span>{r.label}</span>
                    {r.hint && (
                      <span className="ml-1.5 text-xs" style={{ color: "var(--faint)" }}>
                        {r.hint}
                      </span>
                    )}
                  </div>
                </td>
                <td className="py-1 text-right tabular-nums">{fmtInt(r.value)}</td>
                <td className="whitespace-nowrap px-4 py-1 text-right tabular-nums">{r.aside}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(footer || more) && (
        <div className="mt-auto flex justify-between border-t px-4 py-2.5 text-xs" style={{ borderColor: "var(--line)", color: "var(--muted)" }}>
          <span>{footer}</span>
          {more && (
            <Link href={more} style={{ color: "var(--accent)" }}>
              View all →
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
