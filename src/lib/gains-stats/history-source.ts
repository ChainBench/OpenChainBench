import { unstable_cache } from "next/cache";
import { historySchema } from "./history-schema";
import { type GainsView, toGainsView } from "./series";

const DEFAULT_URL =
	"https://kv.openchainbench.com/aggregate/gains-stats/history.json";
const FETCH_TIMEOUT_MS = 15_000;
const REVALIDATE_S = 3600;

async function loadGainsView(): Promise<GainsView | null> {
	const url = process.env.GAINS_STATS_HISTORY_URL?.trim() || DEFAULT_URL;
	const res = await fetch(url, {
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		cache: "no-store",
	});
	if (!res.ok)
		throw new Error(`gains-stats history ${url} answered ${res.status}`);
	const parsed = historySchema.safeParse(await res.json());
	if (!parsed.success) {
		console.warn(
			`gains-stats history rejected: ${parsed.error.issues[0]?.message ?? "schema"}`,
		);
		return null;
	}
	return toGainsView(parsed.data);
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
		console.warn(
			`gains-stats history read failed: ${err instanceof Error ? err.message : String(err)}`,
		);
		return null;
	}
}
