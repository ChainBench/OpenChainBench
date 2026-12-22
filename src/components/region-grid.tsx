"use client";

import { useMemo } from "react";
import type { Benchmark } from "@/types/benchmark";
import { fmtUnit } from "@/lib/format";
import { buildProviderColors } from "@/lib/series-colors";
import { ProviderLogo } from "@/components/provider-logo";

type Props = { benchmark: Benchmark };

const LEGACY_REGIONS = [
  { key: "us-east", label: "US-East" },
  { key: "eu-west", label: "EU-West" },
  { key: "ap-southeast", label: "AP-Southeast" },
] as const;

const REGION_LABELS: Record<string, string> = {
  "us-east": "US-East",
  "us-west": "US-West",
  "eu-west": "EU-West",
  "ap-southeast": "AP-Southeast",
  sgp: "Singapore",
  global: "Global",
};

/** Columns are driven by the live spec, not by whatever regions the
 *  snapshot happens to carry (prod and staging share worker snapshots,
 *  so a divergent branch's regions would otherwise leak):
 *   1. dimensions.region declared → those columns, in declared order.
 *   2. aggregate_filters.region pinned → that single column.
 *   3. neither → the legacy fixed three-column layout. */
const SAME_REGION: Record<string, string> = { "ap-southeast": "sgp" };

function sameRegion(pointRegion: string, columnKey: string): boolean {
  const canonical = (k: string) => SAME_REGION[k] ?? k;
  return canonical(pointRegion) === canonical(columnKey);
}

function regionColumns(b: Benchmark): { key: string; label: string }[] {
  const dims = (b.dimensions?.region ?? []).filter((r) => r.value !== "all");
  if (dims.length > 0) return dims.map((r) => ({ key: r.value, label: r.label }));
  const pinned = b.aggregateFilters?.region;
  if (pinned) return [{ key: pinned, label: REGION_LABELS[pinned] ?? pinned }];
  return [...LEGACY_REGIONS];
}

export function RegionGrid({ benchmark }: Props) {
  const { results, unit, extras } = benchmark;

  const REGIONS = useMemo(() => regionColumns(benchmark), [benchmark]);

  // Both maps recompute O(n*m) over results × regions. Memoise so the
  // grid doesn't reprice every cell on each parent re-render (parent
  // re-renders on every chain/region tab change and every chart view
  // switch, none of which touch results or extras.regions).
  const colors = useMemo(() => buildProviderColors(results), [results]);
  const regionMax = useMemo(() => {
    const map = new Map<string, number>();
    for (const region of REGIONS) {
      let m = 0;
      for (const r of results) {
        const point = extras.regions[r.slug]?.find((p) =>
          sameRegion(p.region, region.key)
        );
        if (point && point.p50 > m) m = point.p50;
      }
      map.set(region.key, m);
    }
    return map;
  }, [results, extras.regions, REGIONS]);

  if (!results.length) return null;

  return (
    <div className="overflow-x-auto -mx-4 sm:mx-0 px-4 sm:px-0">
      <table
        className="ledger w-full min-w-full sm:min-w-[520px] border-collapse"
      >
        <thead>
          <tr>
            <th
              colSpan={2}
              scope="col"
              className="border-y-2 border-ink py-2 pr-3 text-left w-24 sm:w-52"
            >
              Product
            </th>
            {REGIONS.map((region) => (
              <th
                key={region.key}
                scope="col"
                className="border-y-2 border-ink py-2 pl-3 text-right"
              >
                {region.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {results.map((r) => {
            const points = extras.regions[r.slug] ?? [];
            const isMuted = !REGIONS.some((region) =>
              points.some((p) => sameRegion(p.region, region.key))
            );
            const color = isMuted
              ? "var(--color-ink-faint)"
              : colors.get(r.slug) ?? "var(--color-ink-soft)";
            return (
              <tr
                key={r.slug}
                className={
                  `border-b border-rule ${isMuted ? "opacity-65" : ""}`
                }
              >
                <td className="p-0 align-middle w-1">
                  <span
                    className="block w-[3px] h-7 rounded-sm"
                    style={{ background: color }}
                    aria-hidden
                  />
                </td>
                <td className="py-2.5 pl-2 pr-3 text-[14px] min-w-0">
                  <span className="flex items-center gap-2 min-w-0">
                    <ProviderLogo slug={r.slug} name={r.name} size={20} />
                    <span
                      className="font-semibold truncate min-w-0"
                      style={{
                        color: isMuted ? "var(--color-ink-muted)" : color,
                      }}
                    >
                      {r.name}
                    </span>
                  </span>
                </td>
                {REGIONS.map((region) => {
                  const point = points.find((p) =>
                    sameRegion(p.region, region.key)
                  );
                  const max = regionMax.get(region.key) ?? 1;
                  return (
                    <RegionCell
                      key={region.key}
                      value={point ? fmtUnit(point.p50, unit) : null}
                      pct={point ? Math.max(4, (point.p50 / max) * 100) : 0}
                      color={color}
                    />
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type RegionCellProps = { value: string | null; pct: number; color: string };

function RegionCell({ value, pct, color }: RegionCellProps) {
  if (value === null) {
    return <td className="py-2.5 pl-3 text-right text-ink-faint">—</td>;
  }
  return (
    <td className="py-2.5 pl-3 text-right whitespace-nowrap">
      <span className="inline-flex items-center gap-3 justify-end">
        <span
          className={[
            "relative hidden sm:inline-block w-20 h-1.5",
            "rounded-full bg-rule overflow-hidden",
          ].join(" ")}
          aria-hidden
        >
          <span
            className="absolute inset-y-0 left-0 rounded-full"
            style={{ width: `${pct}%`, background: color }}
          />
        </span>
        <span className="text-ink min-w-[4.5rem]">{value}</span>
      </span>
    </td>
  );
}
