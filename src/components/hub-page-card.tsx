import Link from "next/link";
import { Footer } from "@/components/benchmark-card";
import { CATEGORY_COLOR } from "@/lib/category-colors";

export type HubPageCardData = {
  href: string;
  title: string;
  summary: string;
  category: string;
  venues: string[];
  kind: string;
};

export function HubPageCard({ page }: { page: HubPageCardData }) {
  const catColor = CATEGORY_COLOR[page.category] ?? "var(--color-ink-muted)";
  return (
    <Link href={page.href} className="card-soft p-6 flex flex-col gap-4 group">
      <span className="label-mono" style={{ color: catColor }}>
        {page.category}
      </span>
      <h3 className="display text-xl text-ink leading-tight">{page.title}</h3>
      <p className="text-sm text-ink-soft leading-snug">{page.summary}</p>
      <div className="mt-auto border-t border-rule pt-4 grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
        <Footer
          label="Venues"
          value={page.venues.length.toString()}
          srSuffix={`${page.venues.length === 1 ? "venue" : "venues"} compared.`}
        />
        <div className="min-w-0 sm:col-span-2">
          <p className="label-mono text-ink-faint">Type</p>
          <p className="mt-1 text-sm text-ink truncate">{page.kind}</p>
        </div>
      </div>
    </Link>
  );
}
