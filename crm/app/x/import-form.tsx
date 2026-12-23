"use client";

import { type FormEvent, type ReactNode, useActionState } from "react";
import { bannerStyle } from "@/components/ui";
import { sizeRefusal } from "@/lib/x-export";
import { runXImport, runXUndo } from "./actions";
import type { ImportOutcome } from "./import-action";

const NO_ANSWER: ImportOutcome = {
  kind: "failed",
  message: "The CRM did not confirm the change.",
  advice:
    "Reload this page to see the current figures before trying again. If the " +
    "login page opens, your session had ended and nothing was changed.",
};

async function run(
  _previous: ImportOutcome,
  form: FormData,
): Promise<ImportOutcome> {
  const file = form.get("file");
  try {
    if (!(file instanceof File)) return await runXUndo();
    const tooLarge = sizeRefusal(file.size);
    if (tooLarge) {
      return {
        kind: "failed",
        message: tooLarge.problem,
        advice: tooLarge.advice,
      };
    }
    form.set("downloadedAt", String(file.lastModified));
    return await runXImport(form);
  } catch {
    return NO_ANSWER;
  }
}

function focusIfLost(banner: HTMLDivElement | null) {
  if (banner && document.activeElement === document.body) banner.focus();
}

function OutcomeBanner({ outcome }: { outcome: ImportOutcome }) {
  if (outcome.kind === "idle") return null;
  const tone = outcome.kind === "done" ? "var(--good)" : "var(--bad)";
  return (
    <div ref={focusIfLost} tabIndex={-1} style={bannerStyle(tone)}
      className="panel mb-4 px-4 py-3 text-sm [overflow-wrap:anywhere]">
      <p>{outcome.message}</p>
      {outcome.advice ? (
        <p className="mt-0.5 text-xs" style={{ color: "var(--muted)" }}>
          {outcome.advice}
        </p>
      ) : null}
    </div>
  );
}

export function ImportForm({ canUndo, children }: {
  canUndo: boolean;
  children: ReactNode;
}) {
  const [outcome, submit, pending] = useActionState(run, { kind: "idle" });
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (pending) event.preventDefault();
  }
  return (
    <>
      <div aria-live="polite">
        <OutcomeBanner outcome={outcome} />
      </div>
      <section aria-label="Import" className={"panel mb-4 flex flex-wrap " +
        "items-end justify-between gap-x-6 gap-y-3 px-4 py-3"}>
        <div className="min-w-0 text-sm">
          {children}
          {canUndo ? (
            <form action={submit} onSubmit={handleSubmit}>
              <button type="submit" aria-disabled={pending}
                className="py-1 text-xs underline underline-offset-2"
                style={{ color: "var(--muted)" }}>
                Undo last import
              </button>
            </form>
          ) : null}
        </div>
        <form action={submit} onSubmit={handleSubmit}
          className="flex min-w-0 flex-wrap items-end gap-2">
          <label className="grid min-w-0 gap-1 text-xs"
            style={{ color: "var(--muted)" }}>
            Account overview file from X (.csv)
            <input type="file" name="file" accept=".csv,text/csv" required
              className={"max-w-full text-sm text-[var(--ink)] " +
                "file:mr-3 file:rounded-md file:border file:px-2.5 " +
                "file:py-1 file:text-[13px] file:border-[var(--line)] " +
                "file:bg-[var(--panel-2)]"} />
          </label>
          <button type="submit" aria-disabled={pending}
            className="btn pointer-coarse:min-h-11">
            {pending ? "Working…" : "Import file"}
          </button>
        </form>
      </section>
    </>
  );
}
