import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export function CollapsibleCard({
  id,
  title,
  open = false,
  className = "",
  children,
}: {
  id: string;
  title: ReactNode;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details
      open={open}
      id={id}
      className={`${className} group card-soft px-5 py-1`.trim()}
    >
      <summary className="flex cursor-pointer items-center justify-between py-3 list-none">
        <h2 className="label-mono text-ink">{title}</h2>
        <ChevronDown
          size={16}
          strokeWidth={2}
          className="text-ink-muted transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="pb-4 pt-1">{children}</div>
    </details>
  );
}
