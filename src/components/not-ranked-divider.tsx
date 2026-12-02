export const STICKY_HEADING = "sticky left-0 block max-w-[calc(100vw-4rem)] sm:max-w-[calc(100vw-6rem)] lg:max-w-[calc(min(100vw,64rem)-7rem)]";

export function NotRankedDivider({ text, className = "" }: { text: string; className?: string }) {
  return (
    <li role="none" className={className}>
      <p className="font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted">{text}</p>
    </li>
  );
}
