import Link from "next/link";
import type { BenchmarkCardData } from "@/data/benchmarks";
import { Hint } from "@/components/hint";
import { MiniChart } from "@/components/mini-chart";
import { CATEGORY_COLOR } from "@/lib/category-colors";
import { isInsufficient } from "@/lib/citation";
import { fmtValue, unitSuffix } from "@/lib/format";

/**
 * Card tile for the All Benchmarks grid. Self-contained - renders the
 * category badge, title, the citation leader's headline value with that
 * leader named and the bench's own qualifier, a compact
 * MiniChart preview, and a 3-column footer (providers / samples / updated).
 *
 * Three visual states:
 *  - Draft: spec not published. "Draft" pill + chart placeholder.
 *  - Insufficient samples: published but the harness has no usable p50
 *    yet. "Insufficient samples" pill, greyed-out value, chart skipped.
 *  - Live: standard rendering, leader p50 in display style.
 *
 * Prop is the slim `BenchmarkCardData` projection, not the full
 * Benchmark. Keeps the RSC payload for `/benchmarks` to the fields the
 * card actually reads.
 */
export function BenchmarkCard({ benchmark }: { benchmark: BenchmarkCardData }) {
  const b = benchmark;
  const isDraft = b.status === "draft";
  const insufficient = !isDraft && isInsufficient(b);
  const catColor = CATEGORY_COLOR[b.category] ?? "var(--color-ink-muted)";

  // Prefer the canonical leader from citation.ts (reliability floor +
  // insufficient-sample filter applied at projection). Falls back to
  // the raw best of the projected results when the projection never
  // returned a leader (draft, insufficient, or every provider filtered
  // out) so the card still surfaces a headline value instead of "n/a"
  // whenever any result is present.
  const sorted = [...b.results].sort(
    b.higherIsBetter ? (a, x) => x.ms.p50 - a.ms.p50 : (a, x) => a.ms.p50 - x.ms.p50,
  );
  const leader = b.leaderSlug
    ? (sorted.find((r) => r.slug === b.leaderSlug) ?? sorted[0])
    : sorted[0];
  const headlineValue =
    !isDraft && !insufficient && leader ? fmtValue(leader.ms.p50, b.unit) : "n/a";
  // Pass the leader's p50 so unitSuffix mirrors fmtUnit's auto-conversion
  // (e.g. Ethereum finality renders as "15.9 min" not "15.9 s").
  const headlineUnit = unitSuffix(b.unit, leader?.ms.p50).trim();

  // Top-right provider chips - first 3 results, single-letter circle badges.
  const chips = b.results.slice(0, 3);

  return (
    <Link
      href={`/benchmarks/${b.slug}`}
      className="card-soft p-6 flex flex-col gap-4 group"
    >
      {/* Top row - category + draft pill + provider chips */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="label-mono shrink-0"
            style={{ color: catColor }}
          >
            {b.category}
          </span>
          {isDraft && (
            <span className="pill" data-active="false">
              Draft
            </span>
          )}
          {insufficient && (
            <span className="pill" data-active="false">
              Insufficient samples
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {chips.map((r) => (
            <Hint key={r.slug} label={r.name}>
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full border border-rule text-[10px] font-semibold text-ink-muted bg-surface">
                {r.name.charAt(0).toUpperCase()}
              </span>
            </Hint>
          ))}
        </div>
      </div>

      {/* Title */}
      <h3 className="display text-xl text-ink leading-tight">{b.title}</h3>

      {/* Label. The number below is ONE provider's, the citation leader's, so
          the label names it. It used to read "Field composite · P50" on every
          tile: on bridge-quote-latency that published Mobula's 47 ms as the
          field's median, against a real field median of 315 ms from the eight
          rows the bench page serves. The qualifier comes from the bench
          instead of being assumed, because a third of these headlines are a
          latest value or a 7d average rather than a 24h p50. */}
      <p className="label-mono text-ink-faint">
        {b.leaderName
          ? `Leader · ${b.leaderName} (${b.qualifier})`
          : `Best measured (${b.qualifier})`}
      </p>

      {/* Big number row */}
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span
            className={`display-num text-4xl sm:text-5xl tabular ${
              isDraft || insufficient ? "text-ink-faint" : "text-ink"
            }`}
          >
            {headlineValue}
          </span>
          {headlineUnit && !isDraft && !insufficient && (
            <span className="text-xl text-ink-muted tabular">{headlineUnit}</span>
          )}
        </div>
        <span className="label-mono text-ink-faint shrink-0">{b.win.toUpperCase()}</span>
      </div>

      {/* Chart preview - or draft / insufficient placeholder */}
      <div className="min-h-[48px] flex items-center">
        {isDraft ? (
          <p className="label-mono text-ink-faint">Awaiting first run</p>
        ) : insufficient ? (
          <p className="label-mono text-ink-faint">Insufficient samples to rank</p>
        ) : (
          <MiniChart benchmark={b} height={48} legend className="opacity-90 w-full" />
        )}
      </div>

      {/* Divider + footer */}
      <div className="border-t border-rule pt-4 grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
        <Footer
          label="Providers"
          value={b.results.length.toString()}
          srSuffix={`${b.results.length === 1 ? "provider" : "providers"} tracked.`}
        />
        <Footer
          label={`N · ${b.win}`}
          value={b.sampleSize.toLocaleString("en-US")}
          srSuffix={`samples over the ${b.win} window.`}
        />
        <Footer
          label="Updated"
          value={formatUpdated(b.lastRunAt)}
          srSuffix="last refreshed."
        />
      </div>
    </Link>
  );
}

// `srSuffix` is screen-reader-only text appended to the numeric value. it
// also serves as a parser cue so search snippets don't smush sibling values
// (e.g. "522,882" + "11" rendered next to each other had been scraped as a
// nonsense "522,88211" in google's SERP snippet because nothing in the DOM
// signalled where one stat ended and the next began).
export function Footer({
  label,
  value,
  srSuffix,
}: {
  label: string;
  value: string;
  srSuffix?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="label-mono text-ink-faint">{label}</p>
      <p className="relative mt-1 text-sm text-ink truncate tabular">
        {value}
        {srSuffix && <span className="sr-only"> {srSuffix}</span>}
      </p>
    </div>
  );
}

/** "May 6, 2026, 9:17 AM UTC" - matches the spec wording. */
function formatUpdated(iso: string): string {
  if (!iso) return "n/a";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "n/a";
  const date = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const time = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC",
  });
  return `${date}, ${time} UTC`;
}
