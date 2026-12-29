import Link from "next/link";
import { isHexAddressSlug } from "@/lib/slug-shape";

const CARD = "flex flex-col rounded-lg border border-ink/10 bg-paper p-3";

export function HlPeerCard({ slug, name, fees }: { slug: string; name: string; fees: string }) {
  const content = (
    <>
      <span className="truncate text-sm font-semibold text-ink">{name}</span>
      <span className="mt-1 text-base font-semibold tabular-nums text-ink">{fees}</span>
      <span
        className="mt-0.5 text-[10px] text-ink-faint"
        style={{ fontFamily: "var(--font-mono, monospace)" }}
      >
        Fees 30d
      </span>
    </>
  );
  if (isHexAddressSlug(slug)) return <div className={CARD}>{content}</div>;
  return (
    <Link
      href={`/products/${slug}#hl`}
      className={`${CARD} hover:border-ink/30 hover:bg-paper-soft/40`}
    >
      {content}
    </Link>
  );
}
