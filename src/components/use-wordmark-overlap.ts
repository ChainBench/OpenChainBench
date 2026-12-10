import { useEffect, useRef } from "react";

const CHROME_SELECTOR = ".site-rail, .site-rail-edge, .site-topbar";
const LAYOUT_ONLY = new Set(["HTML", "BODY", "MAIN"]);
const REPLACED = new Set(["IMG", "CANVAS", "VIDEO", "INPUT", "BUTTON"]);
const PROBE_STEP_PX = 24;
const PROBE_ROW_PX = 10;
const CLEARANCE_PX = 20;

function paintsSomething(el: Element): boolean {
  if (LAYOUT_ONLY.has(el.tagName)) return false;
  if (el instanceof SVGElement || REPLACED.has(el.tagName)) return true;
  const hasText = Array.from(el.childNodes).some(
    (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
  );
  if (hasText) return true;
  const s = getComputedStyle(el);
  return (
    s.backgroundImage !== "none" ||
    s.backgroundColor !== "rgba(0, 0, 0, 0)" ||
    Number.parseFloat(s.borderTopWidth) > 0
  );
}

function contentAt(x: number, y: number): boolean {
  const hit = document
    .elementsFromPoint(x, y)
    .find((el) => !el.closest(CHROME_SELECTOR));
  return hit !== undefined && paintsSomething(hit);
}

function contentUnder(r: DOMRect): boolean {
  if (r.width === 0) return false;
  const bottom = r.bottom + CLEARANCE_PX;
  for (let y = r.top; y <= bottom; y += PROBE_ROW_PX) {
    for (let x = r.left; x <= r.right; x += PROBE_STEP_PX) {
      if (contentAt(x, y)) return true;
    }
    if (contentAt(r.right, y)) return true;
  }
  return false;
}

export function useWordmarkOverlap(pathname: string) {
  const topbar = useRef<HTMLDivElement>(null);
  const wordmark = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const bar = topbar.current;
    const mark = wordmark.current;
    if (!bar || !mark) return;
    let frame = 0;
    const sync = () => {
      frame = 0;
      bar.style.backgroundPositionY = `${-window.scrollY}px`;
      const overlap = contentUnder(mark.getBoundingClientRect());
      bar.dataset.overlap = String(overlap);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };
    sync();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [pathname]);

  return { topbar, wordmark };
}
