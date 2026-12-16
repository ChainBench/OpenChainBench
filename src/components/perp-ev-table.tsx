import { Fragment, type ReactNode } from "react";
import {
  pct,
  RankCell,
  TD,
  TH,
  TH_LEFT,
  usd,
  VenueCell,
} from "@/components/perp-cost-cells";
import { VenueSiteLink } from "@/components/venue-site-link";
import { type EvModel, type EvRow, REALIZED_VOLATILITY } from "@/lib/perp-cost-ev";
const MINUTE = 1 / 60;

function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
}

const READ_ON = dayOf(REALIZED_VOLATILITY.measuredAt);

function holdLabel(hours: number): string {
  if (hours < MINUTE) return `${Math.max(1, Math.round(hours * 3600))} s`;
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${Math.round(hours / 24)} days`;
}

function EvLine({ ev, rank }: { ev: EvRow; rank: number }) {
  const { parts } = ev;
  return (
    <tr className="border-b border-rule/60">
      <RankCell rank={rank} />
      <td className="px-3 py-3 text-left">
        <VenueCell row={ev.row} compact />
      </td>
      <td className={`${TD} ${ev.ev < 0 ? "text-bad" : "text-good"}`}>
        {usd(ev.ev)}
        <span className="block text-[10px] text-ink-faint">
          {pct(ev.evShareOfMargin * 100, 1)} of margin
        </span>
        {ev.mintedOnLoss ? (
          <span className="block text-[10px] text-ink-faint">
            plus {Math.round(ev.mintedOnLoss.amount).toLocaleString("en-US")}{" "}
            {ev.mintedOnLoss.token}
          </span>
        ) : null}
      </td>
      <td className={TD}>
        {pct(ev.pTakeProfit * 100, 1)}
        <span className="block text-[10px] text-ink-faint">
          over about {holdLabel(ev.holdHours)}
        </span>
      </td>
      <td className={`${TD} hidden sm:table-cell`}>
        <span className="block">fees {usd(parts.fees)}</span>
        <span className="block">liquidation {usd(parts.liquidation)}</span>
        <span className="block text-ink-faint">
          borrowing {parts.borrowing === null ? "not read" : usd(parts.borrowing)}
        </span>
      </td>
    </tr>
  );
}

type VenueName = { name: string; logoKey: string };

function venueNames(rows: EvModel["rows"], keep: (row: EvRow) => boolean): VenueName[] {
  const byName = new Map(rows.filter(keep).map((r) => [r.row.venue.name, r.row.venue.logoKey]));
  return [...byName]
    .map(([name, logoKey]) => ({ name, logoKey }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function linkedNames(venues: VenueName[], suffix = ""): ReactNode {
  return venues.map((v, i) => (
    <Fragment key={v.name}>
      {i > 0 && " and "}
      <VenueSiteLink slug={v.logoKey}>{v.name}</VenueSiteLink>
      {suffix}
    </Fragment>
  ));
}

function laterReadDay(row: EvRow): string | null {
  const { measuredAt } = row.row.venue;
  return measuredAt !== undefined && measuredAt > REALIZED_VOLATILITY.measuredAt ? measuredAt : null;
}

function borrowingSources(rows: EvModel["rows"]): ReactNode {
  const isRead = (r: EvRow) => r.parts.borrowing !== null && r.row.venue.execution === "Oracle pool";
  const read = venueNames(rows, (r) => isRead(r) && laterReadDay(r) === null);
  const laterDays = [...new Set(rows.filter(isRead).map(laterReadDay))]
    .filter((d): d is string => d !== null)
    .sort();
  const unread = venueNames(rows, (r) => r.parts.borrowing === null);
  const clauses: ReactNode[] = [];
  if (read.length > 0) clauses.push(<>{linkedNames(read)} rates were read on the same day</>);
  for (const day of laterDays) {
    const later = venueNames(rows, (r) => isRead(r) && laterReadDay(r) === day);
    clauses.push(<>{linkedNames(later)} rates on {dayOf(day)}</>);
  }
  if (unread.length > 0) {
    const rest =
      unread.length === 1
        ? " rate is not read, so its row leaves it out"
        : " rates are not read, so their rows leave it out";
    clauses.push(<>{linkedNames(unread, "'s")}{rest}</>);
  }
  if (clauses.length === 0) return null;
  return (
    <>
      {" "}
      {clauses.map((c, i) => (
        <Fragment key={i}>
          {i > 0 && "; "}
          {c}
        </Fragment>
      ))}
      .
    </>
  );
}

export function PerpEvTable({ model, heading }: { model: EvModel; heading: "h2" | "h3" }) {
  const H = heading;
  const { cost, rows } = model;
  const best = rows[0] ?? null;
  const vol = REALIZED_VOLATILITY.annual[cost.market];

  return (
    <section className="rounded-2xl border border-rule bg-surface">
      <header className="px-5 pt-5 sm:px-6">
        <p className="font-sans text-[10px] uppercase tracking-[0.18em] text-ink-faint">
          Both paths, weighted
        </p>
        <H className="display mt-1 text-xl text-ink">
          Expected result of one trade, take-profit or liquidation
        </H>
        <p className="mt-2 max-w-2xl text-sm leading-snug text-ink-soft">
          The trade closes at the first price it reaches: the take-profit at the move above, or
          the venue&apos;s liquidation. With no drift in the price, the chance of reaching the
          take-profit first is the room to liquidation over the room plus the move, so before any
          cost every venue breaks even on average. What separates them is what each one takes on
          the way.
        </p>
        {best ? (
          <p className="mt-3 text-sm text-ink-soft">
            Best expected result at {cost.leverage}x on {cost.market}:{" "}
            <strong className="font-semibold text-ink">{best.row.venue.name}</strong>
            {best.row.venue.sub ? ` (${best.row.venue.sub})` : ""},{" "}
            <span className={best.ev < 0 ? "text-bad" : "text-good"}>{usd(best.ev)}</span> per
            trade on {usd(cost.margin)} of margin.
          </p>
        ) : null}
      </header>

      {rows.length === 0 ? (
        <p className="px-5 py-5 text-sm text-ink-soft sm:px-6">
          No venue in this set can open {cost.leverage}x on {cost.market}, so there is no trade to
          weigh. The leverage chips above list the settings where at least one is open.
        </p>
      ) : (
        <div
          className="mt-4 overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label="Expected result of one trade by venue"
        >
          <table className="w-full text-sm">
            <caption className="sr-only">
              Expected result of one trade at {cost.leverage}x on {cost.market}, closing at a{" "}
              {pct(cost.move * 100, 3)} take-profit or at liquidation, best first.
            </caption>
            <thead>
              <tr className="border-y border-rule">
                <th scope="col" className={TH_LEFT}>
                  #
                </th>
                <th scope="col" className={TH_LEFT}>
                  Venue
                </th>
                <th scope="col" className={TH}>
                  Expected result
                </th>
                <th scope="col" className={TH}>
                  Take-profit first
                </th>
                <th scope="col" className={`${TH} hidden sm:table-cell`}>
                  Where it goes
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((ev, i) => (
                <EvLine key={ev.row.venue.id} ev={ev} rank={i + 1} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="px-5 py-5 text-[13px] leading-relaxed text-ink-faint sm:px-6">
        <strong className="font-semibold text-ink">Fees</strong> are what the venue takes on the
        winning close, weighted by its chance, plus what a liquidated position still pays: the
        round trip where the venue returns equity, the opening fee where it is charged on top of
        the margin. <strong className="font-semibold text-ink">Liquidation</strong>{" "}
        is the margin a liquidation takes beyond the price move itself, on the
        venues that forfeit the whole margin.{" "}
        <strong className="font-semibold text-ink">Borrowing</strong> is the venue&apos;s hourly
        rate over the expected hold, which with no drift is the move times the room over the
        variance of the price; where the venue forfeits the margin, only the winning path pays
        it, since a liquidation takes the borrowing with the margin. The volatility is from the{" "}
        {REALIZED_VOLATILITY.window} to {READ_ON}, {pct(vol * 100, 1)} a year on {cost.market}.
        {borrowingSources(rows)}{" "}
        Funding is left out everywhere because it changes sign with the side that pays. PAPER minted
        on a liquidation is shown in tokens and counted as $0: it cannot be transferred and has no
        price. Liquidations are checked on discrete price updates and prices can gap, both of which
        move the real trigger a little closer than the room used here.
      </p>
    </section>
  );
}
