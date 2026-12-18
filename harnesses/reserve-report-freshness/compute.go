package main

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Source maps an Aevum Watch source id to its issuer and asset labels.
type Source struct{ Issuer, Asset string }

// SourceIDs are the Aevum Watch source ids this bench reports, in output order. The harness loops over this
// list, not over watch.json, so a declared source that goes missing from the file still exports valid = 0
// instead of vanishing. Any other id in watch.json is ignored.
var SourceIDs = []string{"usdc", "usdt", "pyusd", "usdg", "usdp", "kraken-por"}

// Sources maps each declared id to its issuer and asset labels.
var Sources = map[string]Source{
	"usdc":       {"circle", "USDC"},
	"usdt":       {"tether", "USDT"},
	"pyusd":      {"paxos", "PYUSD"},
	"usdg":       {"paxos", "USDG"},
	"usdp":       {"paxos", "USDP"},
	"kraken-por": {"kraken", "reserves"},
}

// Watch is the part of aevumprotocol.io/watch.json the harness reads. Fields whose type can vary are
// decoded as any and checked by hand, so one odd value invalidates a row instead of the whole poll.
type Watch struct {
	UpdatedAt any   `json:"updatedAt"`
	Sources   []any `json:"sources"`
	Records   []any `json:"records"`
	Changes   []any `json:"changes"`
}

// Sample is one Prometheus sample. Labels keep their order: provider, issuer, asset, region.
type Sample struct {
	Name   string
	Labels [][2]string
	Value  float64
}

var isoUTC = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$`)

// ToSec accepts only strict UTC ISO 8601 timestamps and returns unix seconds; anything else is NaN.
func ToSec(v any) float64 {
	s, ok := v.(string)
	if !ok || !isoUTC.MatchString(s) {
		return math.NaN()
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return math.NaN()
	}
	return float64(t.UnixMilli()) / 1000
}

func obj(v any) map[string]any { m, _ := v.(map[string]any); return m }
func str(v any) string         { s, _ := v.(string); return s }

// truthy follows JavaScript truthiness, which is what watch.json's producer uses.
func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case float64:
		return x != 0 && !math.IsNaN(x)
	default:
		return true
	}
}

// clockSkew is how far in the future a timestamp may be before it counts as invalid.
const clockSkew = 300

// sampler collects samples, dropping NaN and infinite values.
type sampler struct{ out []Sample }

func (sm *sampler) put(name string, labels [][2]string, v float64) {
	if !math.IsNaN(v) && !math.IsInf(v, 0) {
		sm.out = append(sm.out, Sample{name, labels, v})
	}
}

func b2f(ok bool) float64 {
	if ok {
		return 1
	}
	return 0
}

// Compute turns the Watch JSON into metric samples. now is unix seconds.
// periodEnd and backfilled come from watch.json; the harness never parses labels. backfilled = true means
// the report was already online when monitoring of that source began, so its firstSeenAt is the start of
// monitoring, not the issuer's publication: no publication lag is exported for it.
func Compute(w Watch, now float64) []Sample {
	byID := map[string]map[string]any{}
	for _, sv := range w.Sources {
		if s := obj(sv); s != nil {
			if id := str(s["id"]); id != "" && byID[id] == nil {
				byID[id] = s // first entry wins if an id repeats
			}
		}
	}
	// An updatedAt in the future is not a freshness signal: drop it so the health check alerts.
	updated := ToSec(w.UpdatedAt)
	if updated > now+clockSkew {
		updated = math.NaN()
	}
	sm := &sampler{}
	for _, id := range SourceIDs {
		computeSource(sm, id, byID[id], w, now, updated)
	}
	sm.put("ocb_reserve_watch_updated_timestamp_seconds", nil, updated)
	return sm.out
}

// computeSource adds one issuer's samples. src is its entry in watch.json, or nil if the file doesn't list it.
func computeSource(sm *sampler, id string, src map[string]any, w Watch, now, updated float64) {
	meta := Sources[id]
	L := [][2]string{{"provider", id}, {"issuer", meta.Issuer}, {"asset", meta.Asset}, {"region", "global"}}

	var mine []map[string]any
	sealed := 0
	for _, rv := range w.Records {
		if r := obj(rv); r != nil && str(r["source"]) == id {
			mine = append(mine, r)
			if truthy(r["block"]) && truthy(r["tx"]) {
				sealed++
			}
		}
	}
	sm.put("ocb_reserve_reports_sealed", L, float64(sealed))
	sm.put("ocb_reserve_report_change_events", L, float64(changeEvents(w.Changes, id)))

	latest, ll := latestRecord(src, mine)
	sm.put("ocb_reserve_report_latest_found", L, b2f(latest != nil))
	if latest == nil {
		sm.put("ocb_reserve_report_valid", L, 0)
		return
	}
	sm.put("ocb_reserve_report_latest_sealed", L, b2f(truthy(latest["block"]) && truthy(latest["tx"])))

	periodEnd, ok := latest["periodEnd"]
	if !ok || periodEnd == nil {
		periodEnd = ll["periodEnd"]
	}
	backfilled, ok := latest["backfilled"]
	if !ok || backfilled == nil {
		backfilled = ll["backfilled"]
	}
	end, seen := ToSec(periodEnd), ToSec(latest["firstSeenAt"])
	bf, isBool := backfilled.(bool)
	// The row is valid only when every input behind it is present and possible. An invalid row exports
	// valid = 0 and no age, so it leaves the ranking at once and shows as unresponsive (success reads this
	// gauge) instead of ranking on a wrong number.
	valid := !math.IsNaN(end) && !math.IsNaN(seen) && end <= now && seen >= end && seen <= now && isBool
	sm.put("ocb_reserve_report_valid", L, b2f(valid))
	if !valid {
		return
	}
	// Per-issuer freshness stamp for the health check: only a valid row carries one, so an issuer that
	// turns invalid, or a Watch that stops rebuilding, alerts once per issuer.
	sm.put("ocb_reserve_report_valid_timestamp_seconds", L, updated)
	sm.put("ocb_reserve_report_age_seconds", L, math.Round(now-end))
	sm.put("ocb_reserve_report_seen_age_seconds", L, math.Round(now-seen))
	if !bf {
		sm.put("ocb_reserve_publication_lag_seconds", L, math.Round(seen-end))
	}
}

// changeEvents counts confirmed events where a sealed file changed or disappeared; new reports don't count.
func changeEvents(changes []any, id string) int {
	n := 0
	for _, cv := range changes {
		c := obj(cv)
		if c == nil || str(c["source"]) != id || !truthy(c["confirmedAt"]) {
			continue
		}
		if truthy(c["fingerprintBefore"]) || (truthy(c["type"]) && str(c["type"]) != "NEW") {
			n++
		}
	}
	return n
}

// latestRecord finds the record whose fingerprint matches the source's latestListed (case-insensitive).
func latestRecord(src map[string]any, mine []map[string]any) (latest, ll map[string]any) {
	ll = obj(src["latestListed"])
	want := strings.ToLower(str(ll["fingerprint"]))
	if ll == nil || want == "" {
		return nil, ll
	}
	for _, r := range mine {
		if strings.ToLower(str(r["fingerprint"])) == want {
			return r, ll
		}
	}
	return nil, ll
}

var help = map[string]string{
	"ocb_reserve_publication_lag_seconds":                "Seconds between the end of the period the newest report covers and the moment Aevum first saw it published (only for reports seen appearing, not the initial import). Lower is better.",
	"ocb_reserve_report_age_seconds":                     "Seconds since the end of the period covered by the issuer's newest report.",
	"ocb_reserve_report_seen_age_seconds":                "Seconds since Aevum first saw the issuer's newest report.",
	"ocb_reserve_reports_sealed":                         "Reports from this issuer fingerprinted (keccak-256) and sealed on Ethereum.",
	"ocb_reserve_report_change_events":                   "Confirmed events where a sealed report file changed or disappeared.",
	"ocb_reserve_report_latest_found":                    "1 if the issuer's newest listed report is in the Watch record set.",
	"ocb_reserve_report_latest_sealed":                   "1 if the issuer's newest listed report is sealed on Ethereum.",
	"ocb_reserve_report_valid":                           "1 if the issuer's newest report has a valid period end and first-seen time (strict UTC, period end in the past, seen after it) and a backfilled flag; 0 otherwise, including when watch.json doesn't list the issuer.",
	"ocb_reserve_report_valid_timestamp_seconds":         "When the Aevum Watch JSON was last rebuilt (unix seconds), exported only while the issuer's row is valid. The per-issuer freshness stamp for the health check.",
	"ocb_reserve_watch_updated_timestamp_seconds":        "When the Aevum Watch JSON was last rebuilt (unix seconds).",
	"ocb_reserve_harness_last_success_timestamp_seconds": "Last successful poll (unix seconds).",
	"ocb_reserve_harness_poll_errors_total":              "Failed polls since start.",
}

var labelEscaper = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`)

// Render writes samples in the Prometheus text format, grouped by metric name in first-seen order.
func Render(samples []Sample) string {
	var order []string
	by := map[string][]Sample{}
	for _, s := range samples {
		if _, seen := by[s.Name]; !seen {
			order = append(order, s.Name)
		}
		by[s.Name] = append(by[s.Name], s)
	}
	var sb strings.Builder
	for _, name := range order {
		h := help[name]
		if h == "" {
			h = name
		}
		typ := "gauge"
		if name == "ocb_reserve_harness_poll_errors_total" {
			typ = "counter"
		}
		sb.WriteString("# HELP " + name + " " + h + "\n# TYPE " + name + " " + typ + "\n")
		for _, s := range by[name] {
			sb.WriteString(name)
			if len(s.Labels) > 0 {
				parts := make([]string, len(s.Labels))
				for i, l := range s.Labels {
					parts[i] = l[0] + `="` + labelEscaper.Replace(l[1]) + `"`
				}
				sb.WriteString("{" + strings.Join(parts, ",") + "}")
			}
			sb.WriteString(" " + strconv.FormatFloat(s.Value, 'f', -1, 64) + "\n")
		}
	}
	return sb.String()
}

// Decode parses watch.json. The poll fails, and the last good copy is kept, when the body isn't a JSON object
// or when sources, records or changes is missing, null or not an array: a truncated file must not replace a
// good one (a missing changes list would read as "no changes" while blind). Odd values inside the arrays are
// handled row by row.
func Decode(body []byte) (Watch, error) {
	var w Watch
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(body, &raw); err != nil {
		return w, err
	}
	if raw == nil {
		return w, fmt.Errorf("watch.json: body is null")
	}
	_ = json.Unmarshal(raw["updatedAt"], &w.UpdatedAt)
	for _, f := range []struct {
		key string
		dst *[]any
	}{{"sources", &w.Sources}, {"records", &w.Records}, {"changes", &w.Changes}} {
		v, ok := raw[f.key]
		if !ok {
			return Watch{}, fmt.Errorf("watch.json: %s is missing", f.key)
		}
		if err := json.Unmarshal(v, f.dst); err != nil {
			return Watch{}, fmt.Errorf("watch.json: %s is not an array", f.key)
		}
		if *f.dst == nil {
			return Watch{}, fmt.Errorf("watch.json: %s is null", f.key)
		}
	}
	return w, nil
}
