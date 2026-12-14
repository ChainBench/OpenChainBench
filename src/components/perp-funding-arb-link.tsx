import Link from "next/link";

const PILL = [
  "inline-flex items-center gap-1.5 rounded-full border",
  "border-teal-500/30 bg-teal-500/10 px-3 py-1 hover:bg-teal-500/15",
].join(" ");

export function PerpFundingArbLink() {
  return (
    <Link href="/perps/funding-arb" className={PILL}>
      <span
        className="label-mono text-ink-faint text-[10px]"
        style={{ fontFamily: "var(--font-mono, monospace)" }}
      >
        Screen
      </span>
      <span className="text-ink">Funding arbitrage across venues</span>
    </Link>
  );
}
