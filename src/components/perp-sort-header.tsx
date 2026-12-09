"use client";

export type SortDir = "ascending" | "descending";

const HEADER_CLASS =
  "px-3 py-2 text-[10.5px] font-medium uppercase tracking-wide text-ink-faint";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-teal-500";
const MONO = { fontFamily: "var(--font-mono, monospace)" };

export function SortHeader<K extends string>({
  column,
  label,
  align,
  sortKey,
  sortDir,
  onSort,
}: {
  column: K;
  label: string;
  align: "left" | "right";
  sortKey: K;
  sortDir: SortDir;
  onSort: (key: K) => void;
}) {
  const sort = sortKey === column ? sortDir : undefined;
  const button = [
    HEADER_CLASS,
    FOCUS,
    "w-full min-h-6 whitespace-nowrap inline-flex items-center gap-1",
    align === "right" ? "justify-end" : "",
    sort ? "text-ink" : "hover:text-ink",
  ].join(" ");
  const arrow =
    sort === "descending" ? "▼" : sort === "ascending" ? "▲" : "↕";
  return (
    <th
      scope="col"
      aria-sort={sort}
      className={`p-0 ${align === "right" ? "text-right" : "text-left"}`}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={button}
        style={MONO}
      >
        {label}
        <span aria-hidden="true" className="text-[9px]">
          {arrow}
        </span>
      </button>
    </th>
  );
}

export function PlainHeader({ children }: { children: React.ReactNode }) {
  return (
    <th scope="col" className={HEADER_CLASS} style={MONO}>
      {children}
    </th>
  );
}
