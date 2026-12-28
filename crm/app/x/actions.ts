"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { COOKIE, isValidSession } from "@/lib/auth";
import { xDays } from "@/lib/x-days";
import { importXFile, type ImportOutcome, undoXImport } from "./import-action";

const setup = {
  signedIn: async () => isValidSession((await cookies()).get(COOKIE)?.value),
  days: xDays,
  refresh: () => revalidatePath("/x"),
  now: () => Date.now(),
};

export async function runXImport(form: FormData): Promise<ImportOutcome> {
  return importXFile(form, setup);
}

export async function runXUndo(): Promise<ImportOutcome> {
  return undoXImport(setup);
}
