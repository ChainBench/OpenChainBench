import Link from "next/link";

const PILL = [
  "inline-flex items-center gap-1.5 rounded-full border",
  "border-teal-500/30 bg-teal-500/10 px-3 py-1 hover:bg-teal-500/15",
].join(" ");

export function PerpScreenLink({
  href,
  tag = "Screen",
  children,
}: {
  href: string;
  tag?: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className={PILL}>
      <span
        className="label-mono text-ink-faint text-[10px]"
        style={{ fontFamily: "var(--font-mono, monospace)" }}
      >
        {tag}
      </span>
      <span className="text-ink">{children}</span>
    </Link>
  );
}
