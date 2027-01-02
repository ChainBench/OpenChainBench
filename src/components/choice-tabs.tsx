"use client";

export function ChoiceTabs<Id extends string>({
  choices,
  active,
  onPick,
  label,
}: {
  choices: { id: Id; label: string }[];
  active: Id;
  onPick: (id: Id) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-wrap items-center gap-1 border border-rule rounded p-1 bg-paper-soft w-fit"
    >
      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          aria-pressed={active === choice.id}
          onClick={() => onPick(choice.id)}
          className={`px-3 py-1.5 text-xs font-medium uppercase tracking-[0.14em] rounded transition-colors ${
            active === choice.id
              ? "bg-paper text-ink shadow-sm"
              : "text-ink-muted hover:text-ink"
          }`}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
