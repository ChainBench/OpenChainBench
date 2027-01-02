import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A bench gaining a provider needs the cache keys to move, and remembering is
 * not working.
 *
 * spec.ts already says it, in the note on bench-unfiltered-v93: "A cached
 * entry holds the provider set current when it was written, so a bench gaining
 * a row needs the key to move or the row never appears." It was written on
 * 2026-10-21 after Nova's row stayed invisible for seven minutes of polling
 * and a field-by-field diff of the blob.
 *
 * Two PRs later it happened again, twice over. Pump Bridge (#3188) and
 * FOMO · Mobula (#3226) joined bench 268 and neither moved a key. Both were
 * live in the materialized blob, pump-bridge at p50 269.6 over 939 swaps and
 * fomo-mobula at 297.2 over 2,512, and the board showed 14 rows with ALL
 * selected while the blob held 16 ranked. The note did not prevent the thing
 * the note describes.
 *
 * So the invariant is a test. It hashes every bench's provider set and fails
 * when that hash moves without this file being updated, which cannot happen
 * without the author reading the message below and deciding about the keys.
 *
 * The same shape as the poller test in the harness: the failure is an
 * ABSENCE, a bump that did not happen, and nothing observable at runtime
 * reports it. The page simply renders a row short, which looks like the
 * harness not having data rather than the site not asking for it.
 */
const BENCH_DIR = join(import.meta.dir, "..", "..", "benchmarks");

/** slug -> its provider slugs, read from the YAML without a parser so this
 *  test cannot be broken by a schema change it is not about. */
function providerSets(): string[] {
  const out: string[] = [];
  for (const f of readdirSync(BENCH_DIR).filter((f) => f.endsWith(".yml")).sort()) {
    const src = readFileSync(join(BENCH_DIR, f), "utf8");
    // Providers are the "  - slug: x" entries under `providers:`; the bench's
    // own top-level `slug:` has no leading dash and is not matched.
    const slugs = [...src.matchAll(/^\s+-\s+slug:\s*([A-Za-z0-9._-]+)\s*$/gm)]
      .map((m) => m[1])
      .sort();
    if (slugs.length) out.push(`${f}:${slugs.join(",")}`);
  }
  return out;
}

describe("the provider set behind the cache keys", () => {
  test("has not changed without someone deciding about the cache keys", () => {
    const sets = providerSets();
    const hash = createHash("sha256").update(sets.join("\n")).digest("hex").slice(0, 16);
    const count = sets.reduce((n, s) => n + s.split(":")[1].split(",").length, 0);

    // An ADDITION on 2026-12-22: Nano joins bench 006 l1-finality as a
    // chain row, new to the site (no dimensions): v233/v226, providers-v102.
    //
    // A REMOVAL on 2026-12-18: bench 317 drops Nova x500 and Nova BTC
    // x1000 (kind and bucket dimensions): v230/v223/v139, providers-v98.
    //
    // An ADDITION on 2026-12-16: Carbium joins bench 102 (venue and chain
    // dimensions): v228/v221/v138, providers-v96.
    // An ARRIVAL on 2026-12-16: bench 318 reserve-report-freshness adds
    // six issuer rows (usdc, usdt, pyusd, usdg, usdp, kraken-por). No
    // dimensions: v229/v222 and providers-v97.
    //
    // An ARRIVAL on 2026-12-16: Carbium joins the public cohort of the
    // Solana RPC bench (region and tier dimensions), new to the site:
    // v227/v220/v137, providers-v95.
    //
    // A REMOVAL on 2026-12-16: bench 317 folds Gains x1000 into Gains
    // degen, 500x to 1000x as Gains' app shows it: v226/v219/v136 and
    // providers-v94.
    //
    // An ADDITION on 2026-12-16: Gains x1000 joins bench 317 (kind and
    // bucket dimensions): v225/v218/v135 and providers-v93.
    //
    // An ADDITION on 2026-12-14: Holosol joins the keyed RPC cohort on
    // eight chains (holosol, holosol-cold, holosol-heavy). New to the site,
    // so a product page too: v224/v217/v134 and providers-v92.
    //
    // An ADDITION on 2026-11-16: True Markets joins bench 030 as its
    // 109th Hyperliquid builder (#3615), opened by the operator. New to
    // the SITE, so providers-v moves with the other two; bench 030
    // declares no dimensions, so bench-filters does NOT move. v200/v193
    // and providers-v70. Recomputed from the public builder-fills bucket
    // before merge: 2,904 fills, $51,610 of notional, $11.32 of builder
    // fees, 24 wallets over the 30 files to 2026-11-15, zero fills
    // between those wallets, 2.0 bp on 2,589 of them.
    //
    // An ADDITION on 2026-11-13: MOJO joins bench 030 as its 108th
    // Hyperliquid builder (#3601), opened by the operator. New to the
    // SITE, so providers-v moves with the other two; bench 030 declares
    // no dimensions, so bench-filters does NOT move. v198/v191 and
    // providers-v68. Every figure in the request was recomputed from the
    // public builder-fills bucket before merge rather than read: 1,365
    // fills, $142,513 of notional, $71.26 of builder fees, 113 wallets,
    // exactly 5.0 bp on all 1,365 fills, and zero fills whose
    // counterparty is another wallet of that cohort.
    //
    // An ADDITION on 2026-11-12: BlockVectra joins the public Boba and
    // World Chain cohorts (#3594), with all three region tabs on each.
    // An existing provider gains two appearances: v197/v190/v115 and
    // providers-v67. Both endpoints were probed before merge rather than
    // taken from the issue, which only claimed an identity check: chain
    // id 0x120 and 0x1e0, heads 0 and 1 s old, a batch of ten accepted.
    //
    // An ADDITION on 2026-11-11: BlockVectra joins the public Optimism
    // cohort (#3585), with all three region tabs. An existing provider
    // gains one appearance: v195/v188/v113 and providers-v66.
    //
    // An ADDITION on 2026-11-07: BlockVectra joins the public cohorts on
    // ethereum-rpc and arbitrum-rpc (issue #3573). A provider already on
    // the site, two more appearances: v189/v182/v107 and providers-v62.
    //
    // A REMOVAL on 2026-11-06: thirteen chain RPC pages retire (celo,
    // taiko, kaia, bob, bitlayer, gravity, axelar, hedera, litecoin,
    // soneium, zircuit, merlin, comdex), every row on them with them. No
    // human visitor since tracking began and no outside page pointing at
    // them; see removed-benches.ts. v187/v180/v105 and providers-v61.
    //
    // An ADDITION on 2026-11-05: bench 314 solana-rpc-ws returns, the
    // private Solana WebSocket race (chainstack, fluxrpc, getblock,
    // quicknode). A new bench with a region dimension: v168/v161/v93 and
    // providers-v55.
    //
    // An ADDITION on 2026-11-05: FluxRPC joins the keyed Solana cohort,
    // warm and cold (fluxrpc, fluxrpc-cold). New to the site, so a product
    // page too: v166/v159/v91 and providers-v54.
    //
    // An ADDITION on 2026-11-03: bench 026 validator-yield goes from 7
    // chains to 15 (aptos, near, kaia, algorand, icp, gram, sei, cronos,
    // the slugs the coordinator's registry PR uses). Rows on a board of
    // chains, no dimensions, so bench-filters stays; v149/v142 and
    // providers-v46 for the appearances.
    //
    // An ADDITION on 2026-11-03: bench 313 token-sellability, as a draft.
    // Its two rows are the two sell timings rather than two vendors, so
    // nobody gains a product page, but the provider index still carries the
    // appearances: v147/v140 and providers-v44. bench-filters does NOT move,
    // because the bench declares no dimensions and nothing is invisible on
    // a tab it does not have.
    //
    // An ARRIVAL on 2026-11-10: Thyme Gate joins the public cohorts on
    // ethereum, polygon, optimism and bnb (#3586), contributed from
    // outside. The four endpoints were checked before merge rather
    // than taken on the contributor's word: right chain id, a head
    // block 0 to 10 s old, a batch of ten accepted. New to the SITE,
    // so a product page arrives with it: v193/v186/v111 and
    // providers-v65.
    //
    // An ARRIVAL on 2026-11-09: Bubblemaps joins bench 008 with a key
    // Leo issued in the shared thread. Six of that bench's eleven
    // chains are in scope, because their endpoint answers by address
    // with no chain and rejects a TON address outright while their
    // /v0/chains lists TON. New to the SITE, so a product page
    // arrives with it: v191/v184/v109 and providers-v63.
    //
    // A RETURN on 2026-11-06: Trnch is back on 033 and 304, reversing the
    // withdrawal below with their agreement. The ordering was the
    // withdrawal's in reverse, and for the same reason: the Railway key
    // went back on all three quote probes FIRST, because buildProviders
    // does not construct the provider without it, so the rows would have
    // published nothing had the spec landed first. v184/v177/v102 and
    // providers-v60; the product page did not move this time, because it
    // came back with bench 313 in #3511.
    //
    // A REMOVAL on 2026-11-03, one day after the arrival below: Trnch asked
    // not to be published on quote or latency for now, so both rows go and
    // the registry entry with them. The withdrawal happened in two steps and
    // the order mattered: the Railway key was deleted FIRST, which stops the
    // provider being constructed at all, so we stopped spending their rate
    // limit when they asked rather than when this merged. v142/v135/v80 and
    // providers-v40, which moves because a product page leaves too.
    //
    // Re-recorded on 2026-11-02 with bench-unfiltered-v139,
    // all-benchmarks-v132, bench-filters-v77, providers-v38: Trnch joins
    // benches 033 and 304 on Robinhood Chain. An ADDITION, and a provider
    // new to the site rather than to one bench, so providers-v moves for a
    // product page as well as for the appearances. It is key-gated: without
    // TRNCH_API_KEY the harness never builds it, which is how the row is
    // withdrawn if their terms are settled the other way.
    //
    // Re-recorded on 2026-11-02 with bench-unfiltered-v137,
    // all-benchmarks-v130, bench-filters-v75, providers-v36: SushiSwap
    // joins the two EVM quote benches, 033 and 304. An ADDITION, and the
    // case this test exists for. Both benches declare a chain dimension so
    // bench-filters moves, and the row gains two bench appearances under
    // the registry's existing `sushi` slug, so providers moves too or
    // /products, compare and answers keep listing it two benches short.
    //
    // Re-recorded on 2026-10-30 with bench-unfiltered-v129,
    // all-benchmarks-v122, bench-filters-v67, providers-v34: bench 312
    // paymaster-cost adds nine paymaster vendors.
    //
    // Re-recorded on 2026-10-29 with bench-unfiltered-v118,
    // all-benchmarks-v111, bench-filters-v56, providers-v31.
    //
    // Later the same evening the first three moved again, to v119/v112/v57,
    // for three rounds of bench 311 editorial. This hash did NOT move and
    // must not: it watches the provider SET, and no set changed. A hash that
    // tracked key bumps would have to be re-recorded for every copy edit and
    // would stop meaning anything.
    //
    // The change is an ADDITION, bench 311 rpc-api-coverage. All four keys
    // moved: it declares a chain dimension, so bench-filters is not optional,
    // and its six providers gain an appearance in the RPCs category, so
    // providers-v moves too or /products, compare and answers keep listing
    // them one bench short.
    //
    // Second ADDITION: Helius enters the keyed Solana cohort of
    // solana-rpc, warm and cold, on 2026-10-30. It is the one
    // Solana-native provider the review named that we can actually use,
    // Triton being paid only, and it had never been probed: the harness
    // listed it and budgeted it, the Railway URL variable was simply never
    // set, so the published cohort was Alchemy, Chainstack, GetBlock and
    // Quicknode. All four keys moved again, providers-v32 included, since a
    // provider ENTERING is the case that key exists for. The `-cold` twin
    // needed its alias in BOTH tables, logo-manifest and providers, which
    // three sibling tests caught before this one did.
    // A REMOVAL this time, on 2026-11-02: bench 311 rpc-api-coverage is
    // retired and its API capability matrix moves onto the eight chain RPC
    // pages, under the Private tab. The data is per (provider, chain), which
    // is the granularity of a chain page, so a cross-chain board was the
    // wrong home for it and its all-chains view had to average a provider
    // over whichever chains it served. Six providers therefore LOSE an
    // appearance in the RPCs category, which is the case providers-v exists
    // for as much as an arrival is: v38 to v39, with the other three at
    // v140/v133/v78.
    // An ARRIVAL on 2026-11-03: BlockVectra's keyless endpoints join the
    // Ink, Unichain and Fraxtal RPC pages (issue #3462). New to the site,
    // so providers-v moves with the other three: v41, v143/v136/v81.
    // An ADDITION on 2026-11-03: a keyed-heavy tier on the eight chain RPC
    // pages, six providers each under a `-heavy` slug, measured on a
    // Multicall3 of fifty state reads. Both alias tables gained a line per
    // vendor in the same change, for the reason the cold tier's comment in
    // providers.ts spells out: a tier slug without an alias builds its own
    // /products page with the vendor's title. All four keys moved.
    // 2026-11-03: BlockVectra joins the Katana RPC page (issue #3462), one
    // more appearance for a provider already on the site: v52, v157/v150/v87.
    // 2026-11-13: Alchemy joins the seven keyed WebSocket races, a provider
    // already on the site: v199/v192/v116, providers-v69.
    // An ARRIVAL on 2026-11-17: Metastreams joins bench 001 and bench 004,
    // new to the site: v201/v194/v117, providers-v71.
    // An ADDITION on 2026-11-18: Codex joins bench 008 on seven of its
    // eleven chains, a provider already on the site: v202/v195/v118,
    // providers-v72.
    // An ARRIVAL on 2026-11-19: RpcNode joins ten public RPC benches and
    // the rpc-capabilities aggregate, new to the site: v203/v196/v119,
    // providers-v73.
    // A REMOVAL on 2026-11-19: RpcNode leaves four of those chains, whose
    // public tier refuses the probe: v204/v197/v120, providers-v74.
    // An ADDITION on 2026-11-19: RpcNode joins the Bitcoin, Bitcoin Cash,
    // Dogecoin and Aptos RPC benches: v206/v199/v122, providers-v75.
    // A CHAIN change on 2026-11-19: bench 004 adds Base and Robinhood
    // tabs, so its per-chain provider set moves: v207/v200/v123,
    // providers-v76.
    // An ADDITION on 2026-11-20: FiatBear joins bench 030 (no
    // dimensions): v208/v201, providers-v77.
    // An ADDITION on 2026-11-22: seven CEX rows join bench 007, which
    // has chain tabs: v210/v203/v125, providers-v78.
    // An ADDITION on 2026-11-23: Metastreams joins benches 305 and 008:
    // v211/v204/v126, providers-v80.
    // An ADDITION on 2026-11-24: PerpSlap joins bench 030 (no
    // dimensions): v213/v206, providers-v81.
    // An ADDITION on 2026-11-27: Prow joins bench 030 (no
    // dimensions): v214/v207, providers-v82.
    // A REMOVAL on 2026-11-30: GeckoTerminal leaves bench 001, whose
    // headline became First to report (pct): v216/v209/v128,
    // providers-v83.
    // An ADDITION on 2026-12-05: Variational joins bench 007 (chain
    // dimension), and Vectorial Data Terminal joins bench 030 (no
    // dimensions): v217/v210/v129, providers-v85.
    // An ARRIVAL on 2026-12-08: Willow joins the public cohorts of seven
    // RPC benches (Ethereum, Optimism, Arbitrum, Base, Unichain, Ink,
    // Robinhood Chain), new to the site: v218/v211/v130, providers-v86.
    // An ARRIVAL on 2026-12-08: benches 315 and 316 (dev-only) carry the
    // six bench 001 feeds: v219/v212/v131, providers-v87.
    // An ADDITION on 2026-12-09: EntropyIO joins bench 030 (no
    // dimensions): v221/v214, providers-v89.
    // An ADDITION on 2026-12-17: Willow joins the keyed cohorts of four RPC
    // benches (Ethereum, Arbitrum, Base, Robinhood Chain): v231/v224/v140,
    // providers-v99.
    // An ADDITION on 2026-12-22: LCX Liberty DEX joins benches 033 and 304
    // (chain and region dimensions): v234/v227/v143, providers-v103.
    //
    // An ADDITION on 2026-12-21: BlockVectra joins the public cohorts of six
    // RPC benches (Base, Hyperliquid/HyperEVM, Polygon, Robinhood Chain,
    // Avalanche, Scroll; #3872): v233/v226/v142, providers-v102.
    // An ADDITION on 2026-12-22: ZecBlock joins the Zcash RPC bench (#3912):
    // v235/v228/v144, providers-v104.
    // An ADDITION on 2026-12-23: BlockVectra joins benches 282 (rpc-cost) and
    // 283 (rpc-free-tier) (#3871): v237/v230/v145, providers-v106.
    // A REMOVAL on 2026-12-24: the privacy reset drops benches 301, 306, 307
    // and 308, and Maya with them: v238/v231/v146, providers-v107.
    // An ADDITION on 2026-12-24: benches 320 and 321 (privacy routes) bring
    // eleven new providers and Maya back: v239/v232/v147, providers-v108.
    // A SPLIT on 2026-12-24: the privacy benches become nine (320 to 328)
    // with thirteen more providers: v240/v233/v148, providers-v109.
    // An ADDITION on 2026-12-28: Feel.cash joins bench 030 (no
    // dimensions): v247/v240, providers-v114.
    // An ADDITION on 2026-12-28: BlockVectra joins Gnosis, ZKsync, Linea, Mantle, Monad
    // public cohorts: v248/v241/v155, providers-v115.
    // An ARRIVAL on 2026-12-28: BlockReq joins the Ethereum, Base, Arbitrum, BNB Chain,
    // Polygon, Optimism public cohorts: v249/v242/v156, providers-v116.
    // An ADDITION on 2026-12-29: BlockVectra joins the public Sonic and
    // Berachain cohorts: v256/v249/v163, providers-v119.
    // An ARRIVAL on 2026-12-30: bench 335 nano-rpc adds four Nano node
    // operators, new to the site: v258/v251/v165, providers-v121.
    // An ADDITION on 2026-12-31: HyperPodium joins bench 030 (no
    // dimensions): v261/v254, providers-v124.
    // An ADDITION on 2026-12-31: Nano joins bench 031 network-fees as an
    // L1 row (no dimensions): v266/v259, providers-v126.
    // An ARRIVAL on 2027-01-02: Ours, new to the site, joins perp-fees and
    // perp-active-markets: v267/v260/v172, providers-v127.
    // An ADDITION on 2027-01-02: BTB Finance joins bench 067 (no
    // dimensions): v268/v261, providers-v128.
    expect(
      hash,
      [
        "A bench's provider set changed, which means a cached entry written",
        "before your change holds the OLD set and the new row will never",
        "appear on the page however good the data is.",
        "",
        "Before updating the hash below, move the keys in src/lib/spec.ts:",
        "  bench-unfiltered-vN   always",
        "  all-benchmarks-vM     always, and its lockstep note names the new N",
        "  bench-filters-vK      if the bench declares dimensions, or the row",
        "                        is invisible on every tab but the default",
        "  providers-vP          in src/lib/providers.ts, or /products,",
        "                        compare and answers keep the old appearances",
        "",
        "Then set EXPECTED to the hash in this failure, and add the provider",
        `to PRODUCT_NAMES if it needs a display name. Providers now: ${count}.`,
      ].join("\n"),
    ).toBe("a8e62e609e267553");
  });
});
