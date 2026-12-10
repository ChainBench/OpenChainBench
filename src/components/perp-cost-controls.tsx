"use client";

import { LEVERAGE_RANGE } from "@/lib/perp-cost-model";

/**
 * The leverages where something actually changes: each is a venue's cap, its
 * minimum, or the only leverage one product trades at. Typing 500 to discover
 * that the x500 degen pair exists is not discoverable, a chip is.
 */
const LEVERAGE_PICKS = [1, 10, 25, 40, 50, 100, 200, 500, 1000];

export const LABEL = "block font-sans text-[10px] uppercase tracking-[0.16em] text-ink-faint mb-1.5";

export function numberInputClass(valid: boolean): string {
  return [
    "w-full rounded-xl border bg-paper px-3.5 py-2.5 font-mono text-sm tabular-nums",
    "focus:outline-none transition-colors",
    valid ? "border-ink/15 text-ink focus:border-ink/40" : "border-bad text-ink",
  ].join(" ");
}

export function Segmented<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
}: {
  id: string;
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <span className={LABEL} id={`${id}-label`}>
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        className="flex gap-1 rounded-xl border border-ink/15 bg-paper p-1"
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={`flex-1 rounded-lg px-4 py-1.5 font-mono text-xs transition-colors ${
              value === option.value
                ? "bg-ink text-paper font-semibold"
                : "text-ink-faint hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export type Leverages = readonly [number, ...number[]];

export function initialLeverage(leverages: Leverages | undefined): string {
  return String(leverages ? leverages[0] : LEVERAGE_RANGE.default);
}

export function acceptedRange(leverages: Leverages | undefined): string {
  return leverages
    ? "margin $1 to $1,000,000,000"
    : "margin $1 to $1,000,000,000, leverage 1x to 1000x";
}

export function LeverageControl({
  leverages,
  raw,
  valid,
  onChange,
}: {
  leverages: Leverages | undefined;
  raw: string;
  valid: boolean;
  onChange: (raw: string) => void;
}) {
  if (leverages) {
    return (
      <Segmented
        id="perp-cost-leverage"
        label="Leverage"
        options={leverages.map((lev) => ({ value: String(lev), label: `${lev}x` }))}
        value={raw}
        onChange={onChange}
      />
    );
  }
  return (
    <div>
      <label htmlFor="perp-cost-leverage" className={LABEL}>
        Leverage
      </label>
      <input
        id="perp-cost-leverage"
        type="number"
        inputMode="numeric"
        min={LEVERAGE_RANGE.min}
        max={LEVERAGE_RANGE.max}
        step={1}
        value={raw}
        aria-invalid={!valid}
        onChange={(e) => onChange(e.target.value)}
        className={numberInputClass(valid)}
      />
    </div>
  );
}

export function LeverageJumps({
  leverage,
  onPick,
}: {
  leverage: { valid: boolean; value: number };
  onPick: (raw: string) => void;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1.5">
      <span className="mr-1 font-sans text-[10px] uppercase tracking-[0.16em] text-ink-faint">
        Jump to
      </span>
      {LEVERAGE_PICKS.map((lev) => {
        const active = leverage.valid && leverage.value === lev;
        return (
          <button
            key={lev}
            type="button"
            aria-pressed={active}
            onClick={() => onPick(String(lev))}
            className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors ${
              active
                ? "border-accent bg-accent text-white"
                : "border-rule text-ink-faint hover:border-rule-strong hover:text-ink"
            }`}
          >
            {lev}x
          </button>
        );
      })}
    </div>
  );
}
