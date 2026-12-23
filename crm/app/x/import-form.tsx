"use client";

import { type FormEvent, type ReactNode, useActionState } from "react";
import { useFormStatus } from "react-dom";
import { bannerStyle } from "@/components/ui";
import { runXImport, runXUndo } from "./actions";
import type { ImportOutcome } from "./import-action";
import { type ImportRequest, requestImport } from "./import-request";

type Answer = { id: number; outcome: ImportOutcome | null };

const TONES: Record<ImportOutcome["kind"], string> = {
  done: "var(--good)",
  unchanged: "var(--muted)",
  failed: "var(--bad)",
};

async function run(previous: Answer, request: ImportRequest): Promise<Answer> {
  const actions = { importFile: runXImport, undo: runXUndo };
  const outcome = await requestImport(request, actions);
  return { id: previous.id + 1, outcome };
}

function focusIfLost(banner: HTMLDivElement | null) {
  if (banner && document.activeElement === document.body) banner.focus();
}

function OutcomeBanner({ outcome }: { outcome: ImportOutcome }) {
  return (
    <div ref={focusIfLost} tabIndex={-1}
      style={bannerStyle(TONES[outcome.kind])}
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

function SubmitButton({ label, busy, className }: {
  label: string;
  busy: boolean;
  className: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" aria-disabled={busy} className={className}>
      {pending ? "Working…" : label}
    </button>
  );
}

export function ImportForm({ canUndo, children }: {
  canUndo: boolean;
  children: ReactNode;
}) {
  const [{ id, outcome }, submit, busy] =
    useActionState(run, { id: 0, outcome: null });
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (busy) event.preventDefault();
  }
  return (
    <>
      <div aria-live="polite">
        {outcome ? <OutcomeBanner key={id} outcome={outcome} /> : null}
      </div>
      <section aria-label="Import" className={"panel mb-4 flex flex-wrap " +
        "items-end justify-between gap-x-6 gap-y-3 px-4 py-3"}>
        <div className="min-w-0 text-sm">
          {children}
          {canUndo ? (
            <form action={() => submit({ kind: "undo" })}
              onSubmit={handleSubmit}>
              <SubmitButton label="Undo last import" busy={busy}
                className={"py-1 text-xs text-[var(--muted)] underline " +
                  "underline-offset-2 aria-disabled:opacity-40 " +
                  "pointer-coarse:min-h-11"} />
            </form>
          ) : null}
        </div>
        <form action={(form) => submit({ kind: "import", form })}
          onSubmit={handleSubmit}
          className="flex min-w-0 flex-wrap items-end gap-2">
          <label className="grid min-w-0 gap-1 text-xs"
            style={{ color: "var(--muted)" }}>
            Account overview file from X (.csv)
            <input type="file" name="file" accept=".csv,text/csv" required
              className={"max-w-full text-sm text-[var(--ink)] " +
                "file:mr-3 file:rounded-md file:border file:px-2.5 " +
                "file:py-1 file:text-[13px] file:border-[var(--line)] " +
                "file:bg-[var(--panel-2)] pointer-coarse:file:min-h-11"} />
          </label>
          <SubmitButton label="Import file" busy={busy}
            className="btn pointer-coarse:min-h-11" />
        </form>
      </section>
    </>
  );
}
