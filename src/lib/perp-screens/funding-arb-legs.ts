import type { FundingArbRow, FundingQuote } from "./funding-arb";

type Leg = FundingArbRow["long"];

export function legQuote(
  row: FundingArbRow,
  leg: Leg,
): FundingQuote | undefined {
  return row.quotes.find(
    (q) => q.venue === leg.venue && q.venueSymbol === leg.venueSymbol,
  );
}

export function publishesOi(quote: FundingQuote | undefined): boolean {
  if (!quote) return false;
  return (
    quote.openInterestUsd !== undefined ||
    quote.openInterestSplit !== undefined
  );
}

export function legsPublishOi(row: FundingArbRow): boolean {
  return [row.long, row.short].every((leg) =>
    publishesOi(legQuote(row, leg)),
  );
}
