const LABEL =
  "label-mono text-[10px] text-ink-faint mb-1 flex items-center gap-1.5";
const VALUE =
  "text-lg sm:text-2xl font-semibold tabular-nums leading-tight";

export function PerpSummaryCard({
  label,
  value,
  accent,
  tip,
}: {
  label: string;
  value: string;
  accent?: string;
  tip?: string;
}) {
  return (
    <div
      className="card-soft rounded-lg p-3 sm:p-4 border border-ink/15"
      title={tip}
    >
      <p
        className={LABEL}
        style={{ fontFamily: "var(--font-mono, monospace)" }}
      >
        {accent && (
          <span
            className="inline-block w-2 h-2 rounded-full"
            style={{ background: accent }}
          />
        )}
        {label}
      </p>
      <p className={VALUE}>
        {value}
      </p>
    </div>
  );
}
