// reserve-report-freshness: OpenChainBench harness (issue #3843).
// Reads Aevum Watch's public JSON (reserve reports fingerprinted with keccak-256 and sealed on Ethereum
// the day they were first seen) and exposes per-issuer freshness gauges on /metrics.
// Data producer only: no keys, no wallets, one public HTTP GET per poll.
import http from "node:http";

const SOURCE_URL = process.env.SOURCE_URL || "https://aevumprotocol.io/watch.json";
const PORT = Number(process.env.PORT || 2112);
const POLL_SECONDS = Number(process.env.POLL_SECONDS || 3600);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 10000);
const DAY = 86400;

// issuer + asset per Aevum Watch source id
export const SOURCES = {
  usdc: { issuer: "circle", asset: "USDC" },
  usdt: { issuer: "tether", asset: "USDT" },
  pyusd: { issuer: "paxos", asset: "PYUSD" },
  usdg: { issuer: "paxos", asset: "USDG" },
  usdp: { issuer: "paxos", asset: "USDP" },
  "kraken-por": { issuer: "kraken", asset: "reserves" },
};
// Period end and the backfilled flag come from watch.json itself (periodEnd, backfilled), as OpenChainBench asked:
// the harness never parses labels. backfilled = already online when Aevum's monitoring of that source began, so its
// firstSeenAt is the start of monitoring, not the issuer's publication date: no publication lag is exported for it.
const toSec = (t) => (t ? Date.parse(t) / 1000 : NaN);

// Turn the Watch JSON into metric samples. now = unix seconds.
export function compute(watch, now) {
  const recs = watch.records || [];
  const out = [];
  const put = (name, labels, value) => { if (Number.isFinite(value)) out.push({ name, labels, value }); };
  for (const s of watch.sources || []) {
    const meta = SOURCES[s.id];
    if (!meta) continue;
    const L = { provider: s.id, issuer: meta.issuer, asset: meta.asset, region: "global" };
    const mine = recs.filter((r) => r.source === s.id);
    put("ocb_reserve_reports_sealed", L, mine.filter((r) => r.block && r.tx).length);
    // Only files that changed or disappeared after sealing; NEW reports are counted in ocb_reserve_reports_sealed.
    const changed = (watch.changes || []).filter((c) => c.source === s.id && c.confirmedAt && (c.fingerprintBefore || (c.type && c.type !== "NEW"))).length;
    put("ocb_reserve_report_change_events", L, changed);
    const ll = s.latestListed;
    const latest = ll && mine.find((r) => r.fingerprint === ll.fingerprint);
    if (!latest) { put("ocb_reserve_report_latest_found", L, 0); continue; }
    put("ocb_reserve_report_latest_found", L, 1);
    put("ocb_reserve_report_latest_sealed", L, latest.block && latest.tx ? 1 : 0);
    const end = toSec(latest.periodEnd ?? ll.periodEnd);
    const seen = toSec(latest.firstSeenAt);
    put("ocb_reserve_report_age_seconds", L, Math.round(now - end));
    put("ocb_reserve_report_seen_age_seconds", L, Math.round(now - seen));
    const backfilled = latest.backfilled ?? ll.backfilled;
    if (backfilled === false) put("ocb_reserve_publication_lag_seconds", L, Math.round(seen - end));
  }
  put("ocb_reserve_watch_updated_timestamp_seconds", {}, toSec(watch.updatedAt));
  return out;
}

export function render(samples, extra = []) {
  const HELP = {
    ocb_reserve_publication_lag_seconds: "Seconds between the end of the period the newest report covers and the moment Aevum first saw it published (only for reports seen appearing, not the initial import). Lower is better.",
    ocb_reserve_report_age_seconds: "Seconds since the end of the period covered by the issuer's newest report.",
    ocb_reserve_report_seen_age_seconds: "Seconds since Aevum first saw the issuer's newest report.",
    ocb_reserve_reports_sealed: "Reports from this issuer fingerprinted (keccak-256) and sealed on Ethereum.",
    ocb_reserve_report_change_events: "Confirmed events where a sealed report file changed or disappeared.",
    ocb_reserve_report_latest_found: "1 if the issuer's newest listed report is in the Watch record set.",
    ocb_reserve_report_latest_sealed: "1 if the issuer's newest listed report is sealed on Ethereum.",
    ocb_reserve_watch_updated_timestamp_seconds: "When the Aevum Watch JSON was last rebuilt (unix seconds).",
    ocb_reserve_harness_last_success_timestamp_seconds: "Last successful poll (unix seconds).",
    ocb_reserve_harness_poll_errors_total: "Failed polls since start.",
  };
  const by = new Map();
  for (const s of [...samples, ...extra]) (by.get(s.name) || by.set(s.name, []).get(s.name)).push(s);
  const esc = (v) => String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
  let txt = "";
  for (const [name, rows] of by) {
    txt += `# HELP ${name} ${HELP[name] || name}\n# TYPE ${name} ${name === "ocb_reserve_harness_poll_errors_total" ? "counter" : "gauge"}\n`;
    for (const r of rows) {
      const lab = Object.entries(r.labels || {}).map(([k, v]) => `${k}="${esc(v)}"`).join(",");
      txt += `${name}${lab ? `{${lab}}` : ""} ${r.value}\n`;
    }
  }
  return txt;
}

let last = { samples: [], ok: 0, errors: 0 };
async function poll() {
  try {
    const r = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": "openchainbench-reserve-report-freshness/1.0" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const watch = await r.json();
    last = { ...last, samples: compute(watch, Date.now() / 1000), ok: Date.now() / 1000 };
  } catch (e) {
    last.errors++; // fail closed: keep the last good values; the staleness gauge shows it
    console.error(new Date().toISOString(), "poll failed:", e.message);
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  await poll();
  setInterval(poll, POLL_SECONDS * 1000);
  http.createServer((req, res) => {
    if (req.url === "/metrics") {
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
      res.end(render(last.samples, [
        { name: "ocb_reserve_harness_last_success_timestamp_seconds", labels: {}, value: last.ok },
        { name: "ocb_reserve_harness_poll_errors_total", labels: {}, value: last.errors },
      ]));
    } else if (req.url === "/healthz") { res.writeHead(last.ok ? 200 : 503); res.end(last.ok ? "ok" : "no data yet"); }
    else { res.writeHead(404); res.end(); }
  }).listen(PORT, () => console.log(`reserve-report-freshness on :${PORT}/metrics, source ${SOURCE_URL}`));
}
