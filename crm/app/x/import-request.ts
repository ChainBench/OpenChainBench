import { sizeRefusal } from "@/lib/x-export";
import type { ImportOutcome } from "./import-action";

export type ImportRequest =
  | { kind: "import"; form: FormData }
  | { kind: "undo" };
type ImportActions = {
  importFile: (form: FormData) => Promise<ImportOutcome>;
  undo: () => Promise<ImportOutcome>;
};

const NO_ANSWER: ImportOutcome = {
  kind: "failed",
  message: "The CRM did not confirm the change.",
  advice:
    "Reload this page to see the current figures before trying again. If the " +
    "login page opens, your session had ended and nothing was changed.",
};

export async function requestImport(
  request: ImportRequest,
  { importFile, undo }: ImportActions,
): Promise<ImportOutcome> {
  try {
    if (request.kind === "undo") return await undo();
    const { form } = request;
    const file = form.get("file");
    if (file instanceof File) {
      const tooLarge = sizeRefusal(file.size);
      if (tooLarge) {
        const { problem: message, advice } = tooLarge;
        return { kind: "failed", message, advice };
      }
      form.set("downloadedAt", String(file.lastModified));
    }
    return await importFile(form);
  } catch (error) {
    console.error("the CRM did not answer the X request", error);
    return NO_ANSWER;
  }
}
