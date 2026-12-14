import Link from "next/link";
import { Shell } from "@/components/shell";
import { TopList, type ListTab, type TopRow } from "@/components/top-list";
import { TrendChart } from "@/components/trend-chart";
import { Delta, fmtInt, fmtPct } from "@/components/ui";
import { SECTION_LABEL } from "@/lib/channels";
import { readSnapshot, trafficFor, type Snapshot } from "@/lib/snapshot";
import { channelTotals, type DailyPoint, type Traffic } from "@/lib/traffic";
import { parseWindow, withWindow, type ReportWindow } from "@/lib/window";

export const dynamic = "force-dynamic";

const CHANNEL_LABEL = { ai: "AI assistants", search: "Search", social: "Social", direct: "Direct", referral: "Other sites", internal: "Internal" } as const;
const TOP_N = 8;

const CHART_METRICS = {
  visitors: { label: "Visitors", unit: "visitors", pick: (d: DailyPoint) => d.visitors },
  pageviews: { label: "Pageviews", unit: "pageviews", pick: (d: DailyPoint) => d.pageviews },
  sessions: { label: "Sessions", unit: "sessions", pick: (d: DailyPoint) => d.sessions },
  search: { label: "From search", unit: "visitors from search", pick: (d: DailyPoint) => d.search },
  ai: { label: "From AI assistants", unit: "visitors from AI assistants", pick: (d: DailyPoint) => d.ai },
} as const;
type ChartMetric = keyof typeof CHART_METRICS;

type Params = { refresh?: string; w?: string; m?: string; src?: string; pg?: string; geo?: string };
const DEFAULT_VIEW: Record<string, string> = { m: "visitors", src: "domains", pg: "pages", geo: "countries" };

function pick<T extends string>(raw: string | undefined, allowed: readonly T[]): T {
  return allowed.find((a) => a === raw) ?? allowed[0];
}

export default async function Overview({ searchParams }: { searchParams: Promise<Params> }) {
  const [snap, sp] = await Promise.all([readSnapshot(), searchParams]);
  const w = parseWindow(sp.w);
  const t = trafficFor(snap, w.key);
  const metric = pick(sp.m, Object.keys(CHART_METRICS) as ChartMetric[]);
  const src = pick(sp.src, ["domains", "channels"] as const);
  const pg = pick(sp.pg, ["pages", "entries"] as const);
  const geo = pick(sp.geo, ["countries", "devices"] as const);
  const view = (change: Partial<Params>) => {
    const q = new URLSearchParams();
    const next = { m: metric, src, pg, geo, ...change };
    for (const [k, v] of Object.entries(next)) if (v && v !== DEFAULT_VIEW[k]) q.set(k, v);
    return q.toString();
  };
  const href = (change: Partial<Params>) => {
    const s = view(change);
    return withWindow(s ? `/?${s}` : "/", w);
  };
  const tab = (label: string, change: Partial<Params>, current: boolean): ListTab => ({ label, href: href(change), current });
  const chart = CHART_METRICS[metric];
  const points = (t.daily ?? []).map((d) => ({
    day: d.day,
    value: chart.pick(d),
    detail: metric === "visitors" ? `${fmtInt(d.search)} from search · ${fmtInt(d.ai)} from AI` : undefined,
  }));

  return (
    <Shell current="/" view={view({})} snapshot={snap} refreshFlag={sp.refresh} window={w}>
      <StatusStrip snap={snap} kioskDevices={t.kiosks?.devices ?? 0} w={w} />

      <section className="panel">
        <HeadlineTabs t={t} w={w} metric={metric} href={(m) => href({ m })} />
        <div className="px-4 pb-3 pt-4">
          <p className="mb-2 text-xs" style={{ color: "var(--muted)" }}>
            {chart.label} per UTC day, last {points.length} days{w.days > 1 ? ` · shaded: last ${w.days} days` : ""} · the last day is today so far
          </p>
          <TrendChart points={points} unit={chart.unit} recentDays={w.days} />
        </div>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <TopList
          title="Sources"
          tabs={[tab("Domains", { src: "domains" }, src === "domains"), tab("Channels", { src: "channels" }, src === "channels")]}
          columns={[src === "domains" ? "Domain" : "Channel", "Visitors", w.deltaLabel]}
          rows={src === "domains" ? domainRows(t) : channelRows(t)}
          footer={src === "channels" ? "Visitors summed per domain: one visitor from two domains counts twice" : `${fmtInt((t.referrers ?? []).filter((r) => r.visitors > 0).length)} domains`}
          more={withWindow("/audience", w)}
          empty="No referrer data yet."
        />
        <TopList
          title="Top pages"
          tabs={[tab("Pages", { pg: "pages" }, pg === "pages"), tab("Entry pages", { pg: "entries" }, pg === "entries")]}
          columns={pg === "pages" ? ["Page", "Visitors", w.deltaLabel] : ["First page of a session", "Sessions", "Section"]}
          rows={pg === "pages" ? pageRows(t) : entryRows(t)}
          footer={`${fmtInt((t.pages ?? []).filter((p) => p.visitors > 0).length)} pages with a visit`}
          more={withWindow("/pages", w)}
          empty="No page data yet."
        />
        <TopList
          title="Where visitors go"
          note="outbound clicks"
          columns={["Host", "Clicks", w.deltaLabel]}
          rows={outboundRows(t)}
          footer={outboundFooter(t)}
          more={withWindow("/actions", w)}
          empty="No outbound click in the window."
        />
        <TopList
          title={geo === "countries" ? "Countries" : "Devices"}
          tabs={[tab("Countries", { geo: "countries" }, geo === "countries"), tab("Devices", { geo: "devices" }, geo === "devices")]}
          columns={[geo === "countries" ? "Country" : "Device", "Visitors", "Share"]}
          rows={(geo === "countries" ? t.countries : t.devices)?.slice(0, TOP_N).map((c) => ({ key: c.name, label: c.name, value: c.visitors, aside: <span className="flat">{fmtPct(c.share)}</span> })) ?? []}
          more={withWindow("/audience", w)}
          empty="No visitor data yet."
        />
      </div>
    </Shell>
  );
}

function StatusStrip({ snap, kioskDevices, w }: { snap: Snapshot; kioskDevices: number; w: ReportWindow }) {
  const b = snap.benches;
  const h = snap.harness;
  const agents = snap.status.agents;
  const late = b ? b.stale + b.expired : 0;
  return (
    <div className="panel mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 text-sm" style={{ color: "var(--muted)" }}>
      <span>
        <span className="dot mr-1.5" style={{ background: h && h.down.length > 0 ? "var(--bad)" : "var(--good)" }} />
        <b className="font-medium" style={{ color: "var(--ink)" }}>
          {h ? `${h.up}/${h.total}` : "–"}
        </b>{" "}
        harness targets up
      </span>
      <span>
        <b className="font-medium" style={{ color: "var(--ink)" }}>
          {b ? fmtInt(b.total) : "–"}
        </b>{" "}
        benches
        {b && late > 0 && <span style={{ color: "var(--warn)" }}>{` · ${b.stale} stale · ${b.expired} expired`}</span>}
      </span>
      {kioskDevices > 0 && <span>{`${fmtInt(kioskDevices)} kiosk ${kioskDevices === 1 ? "device" : "devices"} held out`}</span>}
      {agents?.error && (
        <span style={{ color: "var(--warn)" }}>
          <span className="dot mr-1.5" style={{ background: "var(--warn)" }} />
          Bot data {agents.at ? `not updated since ${agents.at.slice(0, 10)}` : "never loaded"}
        </span>
      )}
      <Link href={withWindow("/health", w)} className="ml-auto underline underline-offset-2">
        Data health
      </Link>
    </div>
  );
}

function HeadlineTabs({ t, w, metric, href }: { t: Partial<Traffic>; w: ReportWindow; metric: ChartMetric; href: (m: ChartMetric) => string }) {
  const tot = t.totals;
  const e = t.engagedVisitors;
  const cells: { key: ChartMetric | "engaged"; label: string; now?: number; prev?: number }[] = [
    { key: "visitors", label: "Visitors", now: tot?.visitors, prev: tot?.prevVisitors },
    { key: "pageviews", label: "Pageviews", now: tot?.pageviews, prev: tot?.prevPageviews },
    { key: "sessions", label: "Sessions", now: tot?.sessions, prev: tot?.prevSessions },
    { key: "search", label: "From search", now: tot?.searchVisitors, prev: tot?.prevSearchVisitors },
    { key: "ai", label: "From AI assistants", now: tot?.aiVisitors, prev: tot?.prevAiVisitors },
    { key: "engaged", label: "Engaged (2+ pages)", now: e?.visitors, prev: e?.prevVisitors },
  ];
  return (
    <nav className="grid grid-cols-2 border-b sm:grid-cols-3 xl:grid-cols-6" style={{ borderColor: "var(--line)" }} aria-label="Headline figures">
      {cells.map((c) => {
        const body = (
          <>
            <span className="block text-xs" style={{ color: c.key === metric ? "var(--ink)" : "var(--muted)" }}>
              {c.label}
            </span>
            <span className="mt-0.5 block text-2xl font-semibold tabular-nums">{fmtInt(c.now)}</span>
            <span className="mt-0.5 block text-xs">
              {c.now != null && c.prev != null ? <Delta now={c.now} prev={c.prev} /> : null}
              <span className="flat"> vs {fmtInt(c.prev)}</span>
            </span>
          </>
        );
        const cls = "tab block border-r px-4 pb-3 pt-3.5 last:border-r-0";
        return c.key === "engaged" ? (
          <div key={c.key} className={cls} style={{ borderColor: "var(--line)" }} title={`Visitors who opened at least two different pages, ${w.label}; no daily series`}>
            {body}
          </div>
        ) : (
          <Link key={c.key} href={href(c.key)} aria-current={c.key === metric ? "true" : undefined} className={`${cls} hover:bg-[var(--panel-2)]`} style={{ borderColor: "var(--line)" }} scroll={false}>
            {body}
          </Link>
        );
      })}
    </nav>
  );
}

function domainRows(t: Partial<Traffic>): TopRow[] {
  return (t.referrers ?? [])
    .filter((r) => r.visitors > 0)
    .sort((a, b) => b.visitors - a.visitors)
    .slice(0, TOP_N)
    .map((r) => ({
      key: r.domain,
      label: r.domain === "$direct" ? "Direct or unknown" : r.domain,
      hint: CHANNEL_LABEL[r.channel],
      value: r.visitors,
      aside: <Delta now={r.visitors} prev={r.prevVisitors} />,
    }));
}

function channelRows(t: Partial<Traffic>): TopRow[] {
  return channelTotals(t.referrers ?? [])
    .filter((c) => c.visitors > 0)
    .map((c) => ({ key: c.channel, label: CHANNEL_LABEL[c.channel], hint: `${c.domains} domains`, value: c.visitors, aside: <Delta now={c.visitors} prev={c.prevVisitors} /> }));
}

function pageRows(t: Partial<Traffic>): TopRow[] {
  return (t.pages ?? [])
    .filter((p) => p.visitors > 0)
    .sort((a, b) => b.visitors - a.visitors)
    .slice(0, TOP_N)
    .map((p) => ({ key: p.path, label: p.path, value: p.visitors, aside: <Delta now={p.visitors} prev={p.prevVisitors} /> }));
}

function entryRows(t: Partial<Traffic>): TopRow[] {
  return (t.entries ?? []).slice(0, TOP_N).map((e) => ({ key: e.path, label: e.path, value: e.sessions, aside: <span className="flat">{SECTION_LABEL[e.section]}</span> }));
}

function outboundRows(t: Partial<Traffic>): TopRow[] {
  return (t.outbound ?? [])
    .filter((o) => o.clicks > 0)
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, TOP_N)
    .map((o) => ({ key: o.host, label: o.host, hint: o.topPage ? `top page ${o.topPage}` : undefined, value: o.clicks, aside: <Delta now={o.clicks} prev={o.prevClicks} /> }));
}

function outboundFooter(t: Partial<Traffic>): string | undefined {
  const a = t.actions?.find((x) => x.name === "outbound_click");
  return a ? `${fmtInt(a.count)} clicks by ${fmtInt(a.visitors)} visitors` : undefined;
}
