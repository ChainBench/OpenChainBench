import { unstable_cache } from "next/cache";
import { z } from "zod";
import { historySchema } from "./history-schema";
import { type GainsView, toGainsView } from "./series";

const DEFAULT_URL =
	"https://kv.openchainbench.com/aggregate/gains-stats/history.json";
const FETCH_TIMEOUT_MS = 15_000;
const REVALIDATE_S = 3600;
const ISSUES_MAX_CHARS = 2000;

export function gainsHistoryUrl(): string {
	return process.env.GAINS_STATS_HISTORY_URL?.trim() || DEFAULT_URL;
}

async function loadGainsView(): Promise<GainsView> {
	const url = gainsHistoryUrl();
	const res = await fetch(url, {
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		cache: "no-store",
	});
	if (!res.ok)
		throw new Error(`gains-stats history ${url} answered ${res.status}`);
	const parsed = historySchema.safeParse(await res.json());
	if (!parsed.success) {
		throw new Error(
			`gains-stats history ${url} rejected:\n${z.prettifyError(parsed.error).slice(0, ISSUES_MAX_CHARS)}`,
		);
	}
	const view = toGainsView(parsed.data);
	if (!view)
		throw new Error(`gains-stats history ${url} ends before its first day`);
	return view;
}

const getGainsViewCached = unstable_cache(
	loadGainsView,
	["gains-stats-view-v1"],
	{
		revalidate: REVALIDATE_S,
		tags: ["gains-stats"],
	},
);

export async function getGainsView(): Promise<GainsView | null> {
	try {
		return await getGainsViewCached();
	} catch (err) {
		console.error(
			`gains-stats history read failed: ${err instanceof Error ? err.message : String(err)}`,
		);
		return null;
	}
}
