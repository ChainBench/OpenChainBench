import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { CardSize } from "@/lib/share-card/theme";

type PreviewState = "loading" | "shown" | "failed";

export function PreviewStatus({ state }: { state: PreviewState }) {
  return (
    <div
      role="status"
      className={
        state === "shown"
          ? "sr-only"
          : "absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-ink-muted"
      }
    >
      {state === "loading" && (
        <>
          <Loader2
            size={28}
            strokeWidth={1.6}
            className="animate-spin"
            aria-hidden
          />
          <span className="text-[11px] font-medium uppercase tracking-[0.16em]">
            Generating preview…
          </span>
        </>
      )}
      {state === "failed" && (
        <span className="text-sm">
          This preview could not be made. Wait a minute, switch to another
          layout, then come back to this one.
        </span>
      )}
    </div>
  );
}

export function SharePreview({
  src,
  alt,
  size,
}: {
  src: string;
  alt: string;
  size: CardSize;
}) {
  const [state, setState] = useState<PreviewState>("loading");
  return (
    <div
      className="relative border border-rule rounded overflow-hidden bg-paper-soft"
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        width={size.width}
        height={size.height}
        className={`w-full h-auto transition-opacity duration-300 ${
          state === "shown" ? "opacity-100" : "opacity-0"
        }`}
        onLoad={() => setState("shown")}
        onError={() => setState("failed")}
      />
      <PreviewStatus state={state} />
    </div>
  );
}
