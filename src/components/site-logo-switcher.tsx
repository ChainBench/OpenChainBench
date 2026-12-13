"use client";

import { type ComponentType, useEffect, useState } from "react";
import { SiteLogo } from "@/components/site-logo";

const SLOT_QUERY = {
  header: "(pointer: fine) and (min-width: 768px) and (width < 64rem)",
  rail: "(pointer: fine) and (width >= 64rem)",
} as const;

export type LogoSlot = keyof typeof SLOT_QUERY;

type Logo3D = ComponentType<{ size?: number }>;

export function SiteLogoSwitcher({
  slot,
  size = 22,
}: {
  slot: LogoSlot;
  size?: number;
}) {
  const [enable3D, setEnable3D] = useState(false);
  const [Logo3D, setLogo3D] = useState<Logo3D | null>(null);

  useEffect(() => {
    const mq = window.matchMedia(SLOT_QUERY[slot]);
    const sync = () => setEnable3D(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [slot]);

  useEffect(() => {
    if (!enable3D || Logo3D) return;
    let cancelled = false;
    import("@/components/site-logo-3d")
      .then((m) => {
        if (!cancelled) setLogo3D(() => m.SiteLogo3D);
      })
      .catch((err: unknown) => {
        console.warn("3D logo failed to load, keeping the SVG", err);
      });
    return () => {
      cancelled = true;
    };
  }, [enable3D, Logo3D]);

  const sphere = enable3D && Logo3D ? <Logo3D size={size} /> : null;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div className={`absolute inset-0${sphere ? " logo-touch-only" : ""}`}>
        <SiteLogo size={size} />
      </div>
      {sphere && <div className="absolute inset-0">{sphere}</div>}
    </div>
  );
}
