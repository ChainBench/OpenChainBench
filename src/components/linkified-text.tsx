import type { ReactNode } from "react";
import { OutboundLink } from "@/components/outbound-link";
import { linkifyParts } from "@/lib/linkify";

const LINK_CLASS =
  "underline decoration-ink/25 underline-offset-2 hover:decoration-ink/60";

export function LinkifiedText({
  text,
  linkClassName = LINK_CLASS,
  linkIcon,
}: {
  text: string;
  linkClassName?: string;
  linkIcon?: ReactNode;
}) {
  return linkifyParts(text).map((part, i) =>
    part.kind === "link" ? (
      <OutboundLink
        key={i}
        href={part.href}
        target="_blank"
        className={linkClassName}
      >
        {part.label}
        {linkIcon}
      </OutboundLink>
    ) : (
      <span key={i}>{part.value}</span>
    ),
  );
}
