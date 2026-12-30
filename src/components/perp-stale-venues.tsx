import { fmtAsOfUtc } from "@/lib/format";
import { perpVenueDisplayName } from "@/lib/perp-venue-name";
import type { VenueCoverage } from "@/lib/perp-screens/funding-arb";

function staleLine(v: VenueCoverage): string {
  const lastRead = v.asOf ? fmtAsOfUtc(v.asOf) : null;
  const read = lastRead
    ? `last fresh read ${lastRead}`
    : "no successful read yet";
  const error = v.lastError
    ? `, last error ${v.lastError.replace("_", " ")}`
    : "";
  return `${perpVenueDisplayName(v.venue)}: ${read}${error}.`;
}

export function PerpStaleVenues({ venues }: { venues: VenueCoverage[] }) {
  return (
    <div>
      <p className="font-medium text-ink">Left out of this snapshot</p>
      <ul className="mt-1 space-y-0.5">
        {venues.map((v) => (
          <li key={v.venue}>{staleLine(v)}</li>
        ))}
      </ul>
    </div>
  );
}
