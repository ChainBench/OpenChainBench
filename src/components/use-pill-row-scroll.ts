import { useEffect, useRef } from "react";

const SUBPIXEL_SLACK_PX = 1;

function revealInRow(row: HTMLElement, pill: HTMLElement) {
  const style = getComputedStyle(row);
  const box = row.getBoundingClientRect();
  const target = pill.getBoundingClientRect();
  const left = box.left + (Number.parseFloat(style.scrollPaddingLeft) || 0);
  const right = box.right - (Number.parseFloat(style.scrollPaddingRight) || 0);
  if (target.left < left) row.scrollLeft -= left - target.left;
  else if (target.right > right) row.scrollLeft += target.right - right;
}

export function usePillRowScroll(lockedKey: string | null) {
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const row = list.current;
    const active = row?.querySelector<HTMLElement>('[data-active="true"]');
    if (row && active) revealInRow(row, active);
  }, [lockedKey]);

  useEffect(() => {
    const row = list.current;
    if (!row) return;
    const sync = () => {
      const end = row.scrollLeft + row.clientWidth;
      const hidden = end < row.scrollWidth - SUBPIXEL_SLACK_PX;
      row.dataset.overflowRight = String(hidden);
    };
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement) revealInRow(row, e.target);
    };
    sync();
    const layout = new ResizeObserver(sync);
    layout.observe(row);
    row.addEventListener("scroll", sync, { passive: true });
    row.addEventListener("focusin", onFocus);
    return () => {
      layout.disconnect();
      row.removeEventListener("scroll", sync);
      row.removeEventListener("focusin", onFocus);
    };
  }, []);

  return list;
}
