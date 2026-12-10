import { LinkifiedText } from "@/components/linkified-text";

export function MethodologyBullets({
  bullets,
}: {
  bullets: ReadonlyArray<string>;
}) {
  if (bullets.length === 0) return null;
  return (
    <ul className="mt-4 space-y-2 border-t border-ink/10 pt-4 max-w-3xl">
      {bullets.map((bullet, i) => (
        <li
          key={i}
          className="flex gap-2.5 text-sm leading-relaxed text-ink-soft break-words"
        >
          <span aria-hidden className="text-ink-faint select-none">
            &middot;
          </span>
          <span>
            <LinkifiedText text={bullet} />
          </span>
        </li>
      ))}
    </ul>
  );
}
