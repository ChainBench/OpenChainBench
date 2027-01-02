import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'button, [href], textarea, input, select, [tabindex]:not([tabindex="-1"])';

export function useModalDialog(
  open: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  setOpen: (open: boolean) => void,
) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const focusables = () => [
      ...(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []),
    ];

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const inside = focusables();
      const [from, to] = e.shiftKey
        ? [inside.at(0), inside.at(-1)]
        : [inside.at(-1), inside.at(0)];
      if (document.activeElement !== from) return;
      e.preventDefault();
      to?.focus();
    };
    window.addEventListener("keydown", onKey);
    const focusTimer = window.setTimeout(() => focusables()[0]?.focus(), 0);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(focusTimer);
      previouslyFocused?.focus();
    };
  }, [open, dialogRef, setOpen]);
}
