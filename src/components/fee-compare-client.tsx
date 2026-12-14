"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import {
  ArrowRight,
  Loader2,
  AlertCircle,
  Zap,
  ChevronDown,
} from "lucide-react";
import {
  BPS,
  DEFAULT_MARKET,
  type Market,
  MARKETS,
  type MarketRate,
} from "@/lib/fee-compare/markets";
import {
  type Execution,
  TRADE_SIDES,
  type TradeSide,
} from "@/lib/fee-compare/orderbook";

const COMPARABLE_VENUES = [
  { slug: "hyperliquid", name: "Hyperliquid", chain: "Hyperliquid L1" },
  { slug: "gains",       name: "Gains",       chain: "Arbitrum" },
  { slug: "dydx",        name: "dYdX v4",     chain: "Cosmos" },
  { slug: "gmx-v2",      name: "GMX",         chain: "Arbitrum" },
  { slug: "paradex",     name: "Paradex",     chain: "Starknet" },
  { slug: "edgex",       name: "EdgeX",       chain: "StarkEx" },
  { slug: "entropy",     name: "EntropyIO",   chain: "Hyperliquid HIP-3" },
] as const;

type VenueSlug = (typeof COMPARABLE_VENUES)[number]["slug"];

const VENUE_LOGOS: Partial<Record<VenueSlug, string>> = {
  hyperliquid: "/logos/hyperliquid.png",
  gains:       "/logos/gains.png",
  dydx:        "/logos/dydx.svg",
  "gmx-v2":    "/logos/gmx.svg",
  paradex:     "/logos/paradex.jpg",
  edgex:       "/logos/edgex.jpg",
  entropy:     "/logos/entropy.png",
};

const DEFAULT_SIZE_USD = "10000";
const MAX_SIZE_USD = 1_000_000_000;
const MIN_SAVING_USD = 0.01;
const SMALLEST_SHOWN_USD = 0.01;
const SMALLEST_SHOWN_BPS = 0.01;
const THOUSANDS_GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/;

const LABEL_CLASS =
  "block font-sans text-[10px] uppercase tracking-[0.16em] " +
  "text-ink-faint mb-1.5";
const FIELD_CLASS =
  "w-full rounded-xl border border-ink/15 bg-paper py-2.5 text-sm " +
  "font-semibold text-ink focus:border-ink/40 focus:outline-none " +
  "transition-colors";

type VenueResult = {
  slug: string;
  name: string;
  market: MarketRate;
};

type SimulatedTrade = {
  notional: number;
  side: TradeSide;
  aFees: number;
  bFees: number;
  aExecution: Execution;
  bExecution: Execution;
  includesSlippage: boolean;
  saved: number;
  cheaperSlug: string | null;
};

type FeeCompareResult = {
  market: Market;
  venueA: VenueResult;
  venueB: VenueResult;
  simulated: SimulatedTrade | null;
};

function fmt(n: number, decimals = 2) {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtUsd(n: number) {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs > 0 && abs < SMALLEST_SHOWN_USD) return "<$0.01";
  if (abs >= 1000) return sign + "$" + fmt(abs, 0);
  return sign + "$" + fmt(abs, 2);
}

function fmtBps(n: number) {
  if (n > 0 && n < SMALLEST_SHOWN_BPS) return "<0.01";
  return fmt(n, 2);
}

function usdToBps(usd: number, notional: number) {
  return (usd / notional) * BPS;
}

function parseSizeUsd(raw: string): number | null {
  const cleaned = raw.replace(/[\s$]/g, "");
  if (cleaned.includes(",") && !THOUSANDS_GROUPED.test(cleaned)) return null;
  const n = Number(cleaned.replaceAll(",", ""));
  return Number.isFinite(n) && n > 0 && n <= MAX_SIZE_USD ? n : null;
}

function VenueLogo({ slug, size = 28 }: { slug: string; size?: number }) {
  const src = VENUE_LOGOS[slug as VenueSlug];
  if (!src) {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-full bg-ink/15 flex items-center justify-center shrink-0"
      >
        <span className="text-[9px] font-bold text-ink-faint uppercase">
          {slug.slice(0, 2)}
        </span>
      </div>
    );
  }
  return (
    <Image
      src={src}
      alt={slug}
      width={size}
      height={size}
      className="rounded-full object-cover shrink-0"
    />
  );
}

function CheaperBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-500">
      <Zap size={9} strokeWidth={2.5} />
      Cheaper
    </span>
  );
}

function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-500">
      <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
      Live
    </span>
  );
}

function ProtocolBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-ink/8 border border-ink/15 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-ink-faint">
      Protocol
    </span>
  );
}

function SelectField({
  label,
  value,
  onChange,
  icon,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const selectId = useId();
  return (
    <div className="flex-1 min-w-0">
      <label htmlFor={selectId} className={LABEL_CLASS}>
        {label}
      </label>
      <div className="relative">
        {icon && (
          <div className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">
            {icon}
          </div>
        )}
        <select
          id={selectId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${FIELD_CLASS} appearance-none cursor-pointer pr-8 ${
            icon ? "pl-9" : "pl-3.5"
          }`}
        >
          {children}
        </select>
        <div className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-faint">
          <ChevronDown size={14} />
        </div>
      </div>
    </div>
  );
}

function VenueDropdown({
  label,
  value,
  exclude,
  onChange,
}: {
  label: string;
  value: VenueSlug;
  exclude: VenueSlug;
  onChange: (v: VenueSlug) => void;
}) {
  const venue = COMPARABLE_VENUES.find((v) => v.slug === value);
  return (
    <div className="flex-1 min-w-0">
      <SelectField
        label={label}
        value={value}
        onChange={(v) => onChange(v as VenueSlug)}
        icon={<VenueLogo slug={value} size={18} />}
      >
        {COMPARABLE_VENUES.filter((v) => v.slug !== exclude).map((v) => (
          <option key={v.slug} value={v.slug}>
            {v.name}, {v.chain}
          </option>
        ))}
      </SelectField>
      <p className="mt-1 text-[10px] text-ink-faint font-mono">{venue?.chain}</p>
    </div>
  );
}

const SIDE_LABELS: Readonly<Record<TradeSide, string>> = {
  buy: "Long",
  sell: "Short",
};

function SideToggle({
  value,
  onChange,
}: {
  value: TradeSide;
  onChange: (side: TradeSide) => void;
}) {
  return (
    <fieldset className="shrink-0">
      <legend className={LABEL_CLASS}>Side</legend>
      <div className="flex gap-1">
        {TRADE_SIDES.map((side) => (
          <button
            key={side}
            type="button"
            aria-pressed={value === side}
            onClick={() => onChange(side)}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors ${
              value === side
                ? "border-ink bg-ink text-paper"
                : "border-ink/15 bg-paper text-ink hover:border-ink/40"
            }`}
          >
            {SIDE_LABELS[side]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function SizeField({
  value,
  onChange,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
}) {
  const inputId = useId();
  return (
    <div className="flex-1 min-w-0">
      <label htmlFor={inputId} className={LABEL_CLASS}>
        Trade size (USD)
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-ink-faint">
          $
        </span>
        <input
          id={inputId}
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onSubmit()}
          spellCheck={false}
          className={`${FIELD_CLASS} font-mono pl-7 pr-3.5`}
        />
      </div>
    </div>
  );
}

type SideRate =
  | { kind: "rate"; bps: number; note: string; live: boolean }
  | { kind: "missing"; label: string; reason: string };

function missingRateReason(
  name: string,
  market: Market,
  reason: Extract<MarketRate, { status: "unavailable" }>["reason"],
): string {
  switch (reason) {
    case "builder_fee_unavailable":
      return `${name}'s builder fee is not measured right now, so its rate on ${market} is not shown.`;
    case "unsupported":
      return `${name} has no per-market rate here yet.`;
    case "venue_unreachable":
      return `${name} did not return a rate for ${market}. Try again in a minute.`;
  }
}

function sideRate(v: VenueResult, market: Market): SideRate {
  switch (v.market.status) {
    case "listed":
      return {
        kind: "rate",
        bps: v.market.takerBps,
        note: `Taker on ${v.market.symbol}, from ${v.market.source}`,
        live: v.market.live,
      };
    case "unlisted":
      return {
        kind: "missing",
        label: "Not listed",
        reason: `${v.name} does not list ${market}.`,
      };
    case "unavailable":
      return {
        kind: "missing",
        label: "Rate unavailable",
        reason: missingRateReason(v.name, market, v.market.reason),
      };
    default: {
      const unknown: never = v.market;
      return unknown;
    }
  }
}

type SideTrade = {
  notional: number;
  feeUsd: number;
  execution: Execution;
};

type Unavailable = Extract<Execution, { status: "unavailable" }>;

function tradeTotalUsd(trade: SideTrade): number | null {
  const { execution } = trade;
  switch (execution.status) {
    case "filled":
      return trade.feeUsd + execution.slippageUsd;
    case "too_thin":
      return null;
    case "unavailable":
      return trade.feeUsd;
  }
}

function slippageUnavailableNote(reason: Unavailable["reason"]): string {
  switch (reason) {
    case "not_measured":
      return "Oracle-priced: price impact not measured yet";
    case "empty_book":
      return "Order book empty on one side";
    case "crossed_book":
      return "Order book crossed at the moment of the request";
    case "venue_unreachable":
      return "Order book did not load";
    case "impact_unreachable":
      return "Price impact did not load";
  }
}

function SlippageLine({ trade }: { trade: SideTrade }) {
  const { execution } = trade;
  if (execution.status === "unavailable") {
    return (
      <p className="font-sans text-[11px] text-ink-faint">
        Slippage not counted. {slippageUnavailableNote(execution.reason)}
      </p>
    );
  }
  if (execution.status === "too_thin") {
    return (
      <p className="font-sans text-[11px] text-ink-faint">
        Visible book fills only {fmtUsd(execution.fillableUsd)} of this order
      </p>
    );
  }
  const usd = execution.slippageUsd;
  const bps = usdToBps(Math.abs(usd), trade.notional);
  return (
    <p>
      {usd < 0 ? "Price improvement" : "Slippage"} {fmtBps(bps)} bps (
      {fmtUsd(Math.abs(usd))})
    </p>
  );
}

const HEADLINE =
  "font-mono text-2xl sm:text-3xl font-extrabold leading-none tracking-tight";

function headlineBps(rateBps: number, trade: SideTrade | null) {
  if (trade === null) return fmt(rateBps, 2);
  const totalUsd = tradeTotalUsd(trade);
  return totalUsd === null
    ? null
    : fmtBps(usdToBps(totalUsd, trade.notional));
}

function Headline({ bps, wins }: { bps: string | null; wins: boolean }) {
  if (bps === null) {
    return (
      <p className="font-mono text-xl font-bold leading-none text-ink-faint">
        Book too thin
      </p>
    );
  }
  return (
    <p className={`${HEADLINE} ${wins ? "text-emerald-500" : "text-ink"}`}>
      {bps}
      <span className="text-lg font-semibold text-ink-faint ml-1">bps</span>
    </p>
  );
}

function RateSide({
  venue,
  rate,
  trade,
  wins,
  showBadge,
}: {
  venue: VenueResult;
  rate: SideRate;
  trade: SideTrade | null;
  wins: boolean;
  showBadge: boolean;
}) {
  const totalUsd = trade === null ? null : tradeTotalUsd(trade);
  return (
    <div className={`min-w-0 p-4 sm:p-6 ${wins ? "bg-emerald-500/4" : ""}`}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <VenueLogo slug={venue.slug} size={20} />
        <p className="font-bold text-sm text-ink">{venue.name}</p>
        {wins && showBadge && <span className="sm:ml-auto"><CheaperBadge /></span>}
      </div>
      {rate.kind === "rate" ? (
        <>
          <Headline bps={headlineBps(rate.bps, trade)} wins={wins} />
          {trade !== null && (
            <div className="font-mono text-xs text-ink-soft mt-1.5 space-y-0.5">
              {totalUsd !== null && (
                <p className="text-sm">{fmtUsd(totalUsd)}</p>
              )}
              <p>
                Fee {fmt(rate.bps, 2)} bps ({fmtUsd(trade.feeUsd)})
              </p>
              <SlippageLine trade={trade} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            {rate.live ? <LiveBadge /> : <ProtocolBadge />}
            <p className="text-[11px] text-ink-faint">{rate.note}</p>
          </div>
        </>
      ) : (
        <p className="font-mono text-xl font-bold leading-none text-ink-faint">
          {rate.label}
        </p>
      )}
    </div>
  );
}

function savesACent(simulated: SimulatedTrade): boolean {
  return simulated.saved >= MIN_SAVING_USD;
}

function orderText(notional: number, side: TradeSide, market: Market) {
  return `${fmtUsd(notional)} ${market} ${SIDE_LABELS[side].toLowerCase()}`;
}

function orderLabel(simulated: SimulatedTrade, market: Market): string {
  return orderText(simulated.notional, simulated.side, market);
}

type VerdictProps = {
  a: VenueResult;
  b: VenueResult;
  simulated: SimulatedTrade;
  market: Market;
  onRetry: () => void;
};

function verdictSides({ a, b, simulated }: VerdictProps) {
  return [
    { venue: a, execution: simulated.aExecution },
    { venue: b, execution: simulated.bExecution },
  ];
}

function unpricedNotes(props: VerdictProps): string[] {
  return verdictSides(props).flatMap(({ venue, execution }) =>
    execution.status === "unavailable"
      ? [`${venue.name}: ${slippageUnavailableNote(execution.reason)}`]
      : [],
  );
}

function UnpricedVerdict(props: VerdictProps) {
  const notes = unpricedNotes(props);
  return (
    <p className="text-xs text-ink-faint">
      No verdict: slippage could not be priced ({notes.join("; ")}).{" "}
      <button
        type="button"
        onClick={props.onRetry}
        className="font-semibold text-ink underline underline-offset-2"
      >
        Try again
      </button>
    </p>
  );
}

function ThinVerdict(props: VerdictProps) {
  const sides = verdictSides(props);
  const holdings = sides.flatMap(({ venue, execution }) =>
    execution.status === "too_thin"
      ? [`${venue.name} holds ${fmtUsd(execution.fillableUsd)}`]
      : [],
  );
  const fillers = sides.filter((s) => s.execution.status === "filled");
  const filler = fillers.length === 1 ? fillers[0] : undefined;
  const order = orderLabel(props.simulated, props.market);
  const lead = filler
    ? `Only ${filler.venue.name} can fill a ${order} from its visible book`
    : `Neither visible book can fill a ${order}`;
  return (
    <p className="text-xs text-ink-faint">
      {lead}: {holdings.join(", ")}.
    </p>
  );
}

function TradeVerdict(props: VerdictProps) {
  const { a, b, simulated, market } = props;
  if (unpricedNotes(props).length > 0) {
    return <UnpricedVerdict {...props} />;
  }
  if (!simulated.includesSlippage) {
    return <ThinVerdict {...props} />;
  }
  const order = orderLabel(simulated, market);
  const cheap = savesACent(simulated)
    ? [a, b].find((v) => v.slug === simulated.cheaperSlug)
    : undefined;
  if (!cheap) {
    return (
      <p className="text-xs text-ink-faint">
        Same cost to the cent on both venues for a {order} (taker fee and
        slippage).
      </p>
    );
  }
  return (
    <p className="text-xs text-ink-soft">
      <span className="font-semibold text-emerald-500">{cheap.name}</span> is
      cheaper by{" "}
      <span className="font-mono font-bold">
        {fmtBps(usdToBps(simulated.saved, simulated.notional))} bps
      </span>{" "}
      <span className="font-mono">({fmtUsd(simulated.saved)})</span> on a{" "}
      {order}
      <span className="text-ink-faint"> (taker fee and slippage)</span>
    </p>
  );
}

function RateVerdict({
  a,
  b,
  aRate,
  bRate,
  simulated,
  market,
  onRetry,
}: {
  a: VenueResult;
  b: VenueResult;
  aRate: SideRate;
  bRate: SideRate;
  simulated: SimulatedTrade | null;
  market: Market;
  onRetry: () => void;
}) {
  if (aRate.kind === "missing" || bRate.kind === "missing") {
    const reasons = [aRate, bRate].flatMap((r) =>
      r.kind === "missing" ? [r.reason] : [],
    );
    return <p className="text-xs text-ink-faint">{reasons.join(" ")}</p>;
  }
  if (simulated) {
    return (
      <TradeVerdict
        a={a}
        b={b}
        simulated={simulated}
        market={market}
        onRetry={onRetry}
      />
    );
  }
  const diff = Math.abs(aRate.bps - bRate.bps);
  if (diff <= 0.01) {
    return <p className="text-xs text-ink-faint">Rates are approximately equal</p>;
  }
  const cheap = aRate.bps < bRate.bps ? a : b;
  const dearBps = Math.max(aRate.bps, bRate.bps);
  return (
    <p className="text-xs text-ink-soft">
      <span className="font-semibold text-emerald-500">{cheap.name}</span> is{" "}
      <span className="font-mono font-bold">{fmt(diff, 2)} bps</span> cheaper
      <span className="text-ink-faint ml-1">
        ({fmt((diff / dearBps) * 100, 0)}% less)
      </span>
    </p>
  );
}

function winners(
  aRate: SideRate,
  bRate: SideRate,
  result: FeeCompareResult,
): { aWins: boolean; bWins: boolean; showBadge: boolean } {
  const { simulated, venueA, venueB } = result;
  if (simulated) {
    const decided = savesACent(simulated);
    return {
      aWins: decided && simulated.cheaperSlug === venueA.slug,
      bWins: decided && simulated.cheaperSlug === venueB.slug,
      showBadge: decided,
    };
  }
  if (aRate.kind !== "rate" || bRate.kind !== "rate") {
    return { aWins: false, bWins: false, showBadge: false };
  }
  return {
    aWins: aRate.bps < bRate.bps,
    bWins: bRate.bps < aRate.bps,
    showBadge: Math.abs(aRate.bps - bRate.bps) > 0.1,
  };
}

export function RateComparisonCard({
  result,
  onRetry,
}: {
  result: FeeCompareResult;
  onRetry: () => void;
}) {
  const { venueA, venueB, market, simulated } = result;
  const aRate = sideRate(venueA, market);
  const bRate = sideRate(venueB, market);
  const { aWins, bWins, showBadge } = winners(aRate, bRate, result);
  const aTrade = simulated
    ? {
        notional: simulated.notional,
        feeUsd: simulated.aFees,
        execution: simulated.aExecution,
      }
    : null;
  const bTrade = simulated
    ? {
        notional: simulated.notional,
        feeUsd: simulated.bFees,
        execution: simulated.bExecution,
      }
    : null;

  return (
    <CostCard
      subtitle={
        simulated
          ? `Taker fee plus slippage on a ${orderLabel(simulated, market)}`
          : `Taker rate on ${market}`
      }
      sideA={
        <RateSide
          venue={venueA}
          rate={aRate}
          trade={aTrade}
          wins={aWins}
          showBadge={showBadge}
        />
      }
      sideB={
        <RateSide
          venue={venueB}
          rate={bRate}
          trade={bTrade}
          wins={bWins}
          showBadge={showBadge}
        />
      }
      footer={
        <RateVerdict
          a={venueA}
          b={venueB}
          aRate={aRate}
          bRate={bRate}
          simulated={simulated}
          market={market}
          onRetry={onRetry}
        />
      }
    />
  );
}

function CostCard({
  subtitle,
  sideA,
  sideB,
  footer,
}: {
  subtitle: string;
  sideA: ReactNode;
  sideB: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="card-soft rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b border-ink/8">
        <p className="font-bold text-sm text-ink">Trading cost</p>
        <p className="text-xs text-ink-faint mt-0.5">{subtitle}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        {sideA}
        <div className="flex flex-col items-center justify-center px-1.5 sm:px-3">
          <div className="w-px flex-1 bg-ink/10" />
          <div className="rounded-full border border-ink/15 bg-paper px-2.5 py-1 my-2">
            <span className="font-mono text-[11px] font-bold text-ink-faint">VS</span>
          </div>
          <div className="w-px flex-1 bg-ink/10" />
        </div>
        {sideB}
      </div>
      <div className="border-t border-ink/8 px-5 py-3">{footer}</div>
    </div>
  );
}

function PendingSide({
  slug,
  loading,
}: {
  slug: VenueSlug;
  loading: boolean;
}) {
  const venue = COMPARABLE_VENUES.find((v) => v.slug === slug);
  return (
    <div className="min-w-0 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <VenueLogo slug={slug} size={20} />
        <p className="font-bold text-sm text-ink">{venue?.name ?? slug}</p>
      </div>
      <div className={`text-ink-faint ${loading ? "animate-pulse" : ""}`}>
        <p
          className={
            "font-mono text-2xl sm:text-3xl font-extrabold " +
            "leading-none tracking-tight"
          }
        >
          –<span className="text-lg font-semibold ml-1">bps</span>
        </p>
        <div className="font-mono text-xs mt-1.5 space-y-0.5">
          <p className="text-sm">$–</p>
          <p>Fee –</p>
          <p>Slippage –</p>
        </div>
      </div>
    </div>
  );
}

type PendingOrder = {
  venueA: VenueSlug;
  venueB: VenueSlug;
  market: Market;
  sizeUsd: number | null;
  side: TradeSide;
};

function PendingFooter({
  loading,
  error,
}: {
  loading: boolean;
  error: string | null;
}) {
  if (error) {
    return (
      <p role="alert" className="flex items-center gap-2 text-xs text-red-400">
        <AlertCircle size={14} className="shrink-0" />
        {error}
      </p>
    );
  }
  return (
    <p role="status" className="text-xs text-ink-faint">
      {loading
        ? "Reading both order books..."
        : "Press Compare to price this order on both venues."}
    </p>
  );
}

function PendingCostCard({
  order,
  loading,
  error,
}: {
  order: PendingOrder;
  loading: boolean;
  error: string | null;
}) {
  const { venueA, venueB, market, sizeUsd, side } = order;
  return (
    <CostCard
      subtitle={
        sizeUsd === null
          ? `Taker fee plus slippage on one ${market} market order`
          : `Taker fee plus slippage on a ${orderText(sizeUsd, side, market)}`
      }
      sideA={<PendingSide slug={venueA} loading={loading} />}
      sideB={<PendingSide slug={venueB} loading={loading} />}
      footer={<PendingFooter loading={loading} error={error} />}
    />
  );
}

function apiResponseUrl(result: FeeCompareResult): string {
  const params = new URLSearchParams({
    venueA: result.venueA.slug,
    venueB: result.venueB.slug,
    market: result.market,
  });
  if (result.simulated) {
    params.set("notional", String(result.simulated.notional));
    params.set("side", result.simulated.side);
  }
  return `/api/fee-compare?${params}`;
}

export function Results({
  result,
  onRetry,
}: {
  result: FeeCompareResult;
  onRetry: () => void;
}) {
  return (
    <div className="space-y-4">
      <RateComparisonCard result={result} onRetry={onRetry} />
      {result.simulated && (
        <p className="text-[11px] text-ink-faint px-1 leading-relaxed">
          Cost of one market order of that size: the taker fee plus the
          slippage, measured from the mid price at the moment you compare.
          On order book venues the slippage comes from walking the live book.
          Gains and GMX have no order book: their slippage is the spread and
          price impact their contracts add to the oracle price, and it turns
          into a price improvement when the order narrows the gap between
          longs and shorts. GMX charges that price impact when the position
          closes, not when it opens. Funding and borrowing are not included:
          they depend on how long the position stays open.
        </p>
      )}
      <p className="px-1 font-mono text-[11px]">
        <a
          className="lnk inline"
          href={apiResponseUrl(result)}
          target="_blank"
          rel="noopener"
        >
          API response for this comparison (JSON)
        </a>
      </p>
    </div>
  );
}

type InitialProps = {
  initialVenueA?: VenueSlug;
  initialVenueB?: VenueSlug;
  initialMarket?: Market;
};

type ComparisonRequest = {
  venueA: VenueSlug;
  venueB: VenueSlug;
  market: Market;
  size: string;
  side: TradeSide;
};

type ComparisonOutcome =
  | { status: "ok"; result: FeeCompareResult }
  | { status: "error"; error: string };

export async function fetchComparison(
  request: ComparisonRequest,
  sizeUsd: number,
): Promise<ComparisonOutcome> {
  const params = new URLSearchParams({
    venueA: request.venueA,
    venueB: request.venueB,
    market: request.market,
    notional: String(sizeUsd),
    side: request.side,
  });
  try {
    const res = await fetch(`/api/fee-compare?${params}`);
    if (!res.ok) {
      return {
        status: "error",
        error:
          res.status === 429
            ? "Too many comparisons in a minute. Wait a moment and compare again."
            : "The fee comparison could not be loaded. Try again in a minute.",
      };
    }
    return { status: "ok", result: (await res.json()) as FeeCompareResult };
  } catch {
    return {
      status: "error",
      error: "Network error: check your connection and compare again.",
    };
  }
}

function useFeeComparison() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<FeeCompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  function clear() {
    requestSeq.current += 1;
    setLoading(false);
    setResult(null);
    setError(null);
  }

  async function compare(request: ComparisonRequest) {
    const sizeUsd = parseSizeUsd(request.size);
    if (sizeUsd === null) {
      setError("Enter a trade size in USD, above 0 and up to 1,000,000,000.");
      return;
    }

    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setResult(null);

    const outcome = await fetchComparison(request, sizeUsd);
    if (seq !== requestSeq.current) return;
    setLoading(false);
    if (outcome.status === "ok") setResult(outcome.result);
    else setError(outcome.error);
  }

  return { loading, result, error, clear, compare };
}

function CompareButton({
  loading,
  onClick,
}: {
  loading: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className="flex items-center justify-center gap-2 rounded-xl bg-ink px-5 py-2.5 text-sm font-semibold text-paper disabled:opacity-50 hover:opacity-90 transition-opacity"
    >
      {loading ? (
        <Loader2 size={14} className="animate-spin" />
      ) : (
        <ArrowRight size={14} />
      )}
      Compare
    </button>
  );
}

export function FeeCompareClient({
  initialVenueA = "hyperliquid",
  initialVenueB = "gains",
  initialMarket = DEFAULT_MARKET,
}: InitialProps = {}) {
  const [venueA, setVenueA] = useState<VenueSlug>(initialVenueA);
  const [venueB, setVenueB] = useState<VenueSlug>(initialVenueB);
  const [market, setMarket] = useState<Market>(initialMarket);
  const [size, setSize] = useState(DEFAULT_SIZE_USD);
  const [side, setSide] = useState<TradeSide>("buy");
  const { loading, result, error, clear, compare } = useFeeComparison();

  function handleVenueAChange(v: VenueSlug) {
    setVenueA(v);
    if (v === venueB) setVenueB(venueA);
    clear();
  }

  function handleVenueBChange(v: VenueSlug) {
    setVenueB(v);
    if (v === venueA) setVenueA(venueB);
    clear();
  }

  function handleMarketChange(m: string) {
    setMarket(m as Market);
    clear();
  }

  function handleSizeChange(s: string) {
    setSize(s);
    clear();
  }

  function handleSideChange(next: TradeSide) {
    setSide(next);
    clear();
  }

  function handleCompare() {
    void compare({ venueA, venueB, market, size, side });
  }

  return (
    <div className="space-y-6">
      <div className="card-soft rounded-2xl p-5 space-y-4">
        <div className="flex items-end gap-3">
          <VenueDropdown
            label="Venue A"
            value={venueA}
            exclude={venueB}
            onChange={handleVenueAChange}
          />
          <div className="pb-6 shrink-0 text-ink-faint font-mono text-xs font-bold">VS</div>
          <VenueDropdown
            label="Venue B"
            value={venueB}
            exclude={venueA}
            onChange={handleVenueBChange}
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <SelectField label="Asset" value={market} onChange={handleMarketChange}>
            {MARKETS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </SelectField>
          <SizeField
            value={size}
            onChange={handleSizeChange}
            onSubmit={() => !loading && handleCompare()}
          />
          <SideToggle value={side} onChange={handleSideChange} />
          <CompareButton loading={loading} onClick={handleCompare} />
        </div>
      </div>

      {result ? (
        <Results result={result} onRetry={() => !loading && handleCompare()} />
      ) : (
        <PendingCostCard
          order={{
            venueA,
            venueB,
            market,
            sizeUsd: parseSizeUsd(size),
            side,
          }}
          loading={loading}
          error={error}
        />
      )}
    </div>
  );
}
