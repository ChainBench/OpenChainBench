// node test.mjs : offline checks with a small fixture shaped like aevumprotocol.io/watch.json (Dec 14, 2026).
import assert from "node:assert/strict";
import { compute, render } from "./index.mjs";
const d = (s) => Date.parse(s) / 1000;
const watch = {
  updatedAt: "2026-12-14T02:29:10.820Z",
  sources: [
    { id: "usdc", latestListed: { label: "October 2026", periodEnd: "2026-10-31T23:59:59Z", backfilled: true, fingerprint: "0xa" } },
    { id: "usdg", latestListed: { label: "October 2026", periodEnd: "2026-10-31T23:59:59Z", backfilled: false, fingerprint: "0xb" } },
    { id: "usdt", latestListed: { label: "Report dated September 30, 2026 · x.pdf", periodEnd: "2026-09-30T23:59:59Z", backfilled: true, fingerprint: "0xc" } },
  ],
  records: [
    { source: "usdc", label: "October 2026", periodEnd: "2026-10-31T23:59:59Z", backfilled: true, fingerprint: "0xa", firstSeenAt: "2026-11-25T20:13:07.641Z", block: 1, tx: "0x1" },
    { source: "usdt", label: "x", periodEnd: "2026-09-30T23:59:59Z", backfilled: true, fingerprint: "0xc", firstSeenAt: "2026-11-25T19:09:11.879Z", block: 1, tx: "0x1" },
    { source: "usdg", label: "October 2026", periodEnd: "2026-10-31T23:59:59Z", backfilled: false, fingerprint: "0xb", firstSeenAt: "2026-12-10T20:52:07.380Z", block: 2, tx: "0x2" },
  ],
  changes: [{ type: "NEW", source: "usdg", confirmedAt: "x", fingerprintBefore: null }, { type: "CHANGED", source: "usdc", confirmedAt: "x", fingerprintBefore: "0xold" }],
};
const now = d("2026-12-14T21:00:00Z");
const s = compute(watch, now);
const get = (n, p) => s.find((x) => x.name === n && (!p || x.labels.provider === p))?.value;
assert.equal(get("ocb_reserve_publication_lag_seconds", "usdg"), Math.round(d("2026-12-10T20:52:07.380Z") - d("2026-10-31T23:59:59Z"))); // 3,444,728 s = 39.9 d
assert.equal(get("ocb_reserve_publication_lag_seconds", "usdc"), undefined); // initial import: lag unknown
assert.equal(get("ocb_reserve_report_age_seconds", "usdt"), 6469201); // Sep 30 23:59:59 -> Dec 14 21:00, ~74.9 d
assert.equal(get("ocb_reserve_report_change_events", "usdc"), 1); // CHANGED counts, NEW doesn't
assert.equal(get("ocb_reserve_report_change_events", "usdg"), 0);
assert.equal(get("ocb_reserve_reports_sealed", "usdg"), 1);
assert.equal(get("ocb_reserve_report_latest_sealed", "usdt"), 1);
const txt = render(s);
assert.match(txt, /# TYPE ocb_reserve_publication_lag_seconds gauge/);
assert.match(txt, /ocb_reserve_publication_lag_seconds\{provider="usdg",issuer="paxos",asset="USDG",region="global"\} 3444728/);
console.log("all harness tests passed");
