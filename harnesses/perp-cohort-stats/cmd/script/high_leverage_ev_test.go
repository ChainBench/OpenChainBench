package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
	dto "github.com/prometheus/client_model/go"
)

func gtradeDegen(t *testing.T, venue, market string, pair int64, lev, feePerLeg float64) venueTerms {
	t.Helper()
	v := gainsVenue(t, degenLiqParams, lev, feePerLeg)
	v.venue, v.market, v.pair, v.minLev = venue, market, pair, lev
	return v
}

func gainsDegen(t *testing.T, market string, pair int64) venueTerms {
	t.Helper()
	v := gainsVenue(t, degenLiqParams, 700, 0.02)
	v.market, v.pair, v.minLev = market, pair, 200
	return v
}

func gainsX1000(t *testing.T, market string, pair int64) venueTerms {
	t.Helper()
	v := gainsVenue(t, x1000LiqParams, 1000, 0.015)
	v.market, v.pair, v.minLev = market, pair, 700
	return v
}

func fixtureHighLeverageTerms(t *testing.T) []venueTerms {
	t.Helper()
	standard := gainsVenue(t, stdLiqParams, 200, 0.035)
	standard.minLev = 1.1
	return []venueTerms{
		standard,
		gainsDegen(t, "BTC", 300),
		gainsDegen(t, "ETH", 313),
		gainsX1000(t, "BTC", 496),
		gainsX1000(t, "ETH", 497),
		gtradeDegen(t, "nova", "BTC", 300, 500, 0.02),
		gtradeDegen(t, "nova", "ETH", 313, 500, 0.02),
		gtradeDegen(t, "nova", "BTC", 458, 1000, 0.01),
		papertradeVenue(t, ptBTCInstrument),
		papertradeVenue(t, ptETHInstrument),
	}
}

func productsByKey(terms []venueTerms) map[string]highLeverageProduct {
	out := map[string]highLeverageProduct{}
	for _, p := range highLeverageProducts(terms) {
		out[p.id+"|"+p.market] = p
	}
	return out
}

func published(id, market, bucket string) (float64, bool) {
	ch := make(chan prometheus.Metric, 256)
	perpHighLeverageEVPct.Collect(ch)
	close(ch)
	want := map[string]string{"product": id, "kind": market, "bucket": bucket}
	for m := range ch {
		var d dto.Metric
		if err := m.Write(&d); err != nil {
			continue
		}
		match := true
		for _, l := range d.GetLabel() {
			match = match && want[l.GetName()] == l.GetValue()
		}
		if match {
			return d.GetGauge().GetValue(), true
		}
	}
	return 0, false
}

type evVector struct {
	Product  string  `json:"product"`
	Market   string  `json:"market"`
	Leverage float64 `json:"leverage"`
	Move     float64 `json:"move"`
	RoomPct  float64 `json:"roomPct"`
	EvPct    float64 `json:"evPct"`
}

func TestHighLeverageEV_Vectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/perp_cost_ev_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []evVector
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatal(err)
	}
	if len(vectors) == 0 {
		t.Fatal("no vectors")
	}
	products := productsByKey(fixtureHighLeverageTerms(t))
	for _, v := range vectors {
		p, ok := products[v.Product+"|"+v.Market]
		if !ok {
			t.Fatalf("%s %s: product missing", v.Product, v.Market)
		}
		room, ok := p.roomAt(v.Leverage)
		if !ok {
			t.Fatalf("%s %s %.0fx: no room", v.Product, v.Market, v.Leverage)
		}
		approx(t, v.Product+" "+v.Market+" room", room, v.RoomPct/100, 1e-12)
		got, ok := p.expectedResultPct(v.Leverage, v.Move)
		if !ok {
			t.Fatalf("%s %s %.0fx: not open", v.Product, v.Market, v.Leverage)
		}
		approx(t, v.Product+" "+v.Market, got, v.EvPct, 1e-9)
	}
}

func TestPublishHighLeverageEV_Buckets(t *testing.T) {
	terms := fixtureHighLeverageTerms(t)
	products := productsByKey(terms)
	publishHighLeverageEV(terms)
	cases := []struct {
		id, market, bucket string
		lev, move          float64
	}{
		{"aster-shield-flat", "ETH", "max-tp020", 1001, 0.002},
		{"papertrade", "BTC", "max-tp020", 1000, 0.002},
		{"papertrade", "BTC", "all", 500, 0.002},
		{"papertrade", "BTC", "500x-tp050", 500, 0.005},
		{"gains-x500", "BTC", "1000x-tp010", 1000, 0.001},
		{"gains-x500", "ETH", "all", 500, 0.002},
		{"gains-x500", "ETH", "1000x-tp020", 1000, 0.002},
		{"gains-x500", "BTC", "max-tp020", 1000, 0.002},
	}
	for _, c := range cases {
		want, _ := products[c.id+"|"+c.market].expectedResultPct(c.lev, c.move)
		got, ok := published(c.id, c.market, c.bucket)
		if !ok {
			t.Errorf("%s %s %s: not published", c.id, c.market, c.bucket)
			continue
		}
		approx(t, c.id+" "+c.market+" "+c.bucket, got, want, 1e-12)
	}
}

func TestGainsDegenLadder(t *testing.T) {
	degen := productsByKey(fixtureHighLeverageTerms(t))["gains-x500|BTC"]
	cases := []struct {
		lev, room float64
	}{
		{500, (0.80 - 2*0.0002*500) / 500},
		{700, (0.80 - 2*0.0002*700) / 700},
		{701, (0.90 - 2*0.00015*701) / 701},
		{1000, (0.90 - 2*0.00015*1000) / 1000},
	}
	for _, c := range cases {
		room, ok := degen.roomAt(c.lev)
		if !ok {
			t.Fatalf("%.0fx: not open", c.lev)
		}
		approx(t, fmt.Sprintf("room at %.0fx", c.lev), room, c.room, 1e-12)
	}
	if _, ok := degen.expectedResultPct(499, 0.002); ok {
		t.Error("open under 500x, where Gains' app shows no degen leverage")
	}
}

func TestPublishHighLeverageEV_OnlyOpenProducts(t *testing.T) {
	publishHighLeverageEV(fixtureHighLeverageTerms(t))
	for _, key := range [][3]string{
		{"gains-x500", "BTC", "all"}, {"gains-x500", "BTC", "1000x-tp010"},
		{"aster-shield-flat", "ETH", "max-tp020"}, {"moon", "ETH", "1000x-tp050"}, {"papertrade", "ETH", "500x-tp010"},
	} {
		if _, ok := published(key[0], key[1], key[2]); !ok {
			t.Errorf("%v: not published", key)
		}
	}
	for _, key := range [][3]string{
		{"gains-x200", "BTC", "max-tp020"}, {"gains-x1000", "BTC", "1000x-tp020"},
	} {
		if _, ok := published(key[0], key[1], key[2]); ok {
			t.Errorf("%v: published for a product that cannot open there", key)
		}
	}
}

func TestPublishHighLeverageEV_SkipsNova(t *testing.T) {
	publishHighLeverageEV(fixtureHighLeverageTerms(t))
	for _, key := range [][3]string{
		{"nova-x500", "BTC", "all"},
		{"nova-x500", "ETH", "all"},
		{"nova-x1000", "BTC", "1000x-tp010"},
	} {
		if _, ok := published(key[0], key[1], key[2]); ok {
			t.Errorf("%v: published", key)
		}
	}
}

func termsWithout(terms []venueTerms, venue string) []venueTerms {
	var out []venueTerms
	for _, v := range terms {
		if v.venue != venue {
			out = append(out, v)
		}
	}
	return out
}

func TestPublishHighLeverageEV_ClearsDroppedProducts(t *testing.T) {
	terms := fixtureHighLeverageTerms(t)
	publishHighLeverageEV(terms)
	publishHighLeverageEV(termsWithout(terms, "gains"))
	if _, ok := published("gains-x500", "BTC", "all"); ok {
		t.Error("gains-x500 BTC still published after its read failed")
	}
	if _, ok := published("papertrade", "BTC", "all"); !ok {
		t.Error("papertrade BTC dropped with gains")
	}
}

func TestDefaultViewChanges(t *testing.T) {
	terms := fixtureHighLeverageTerms(t)
	raised := append([]venueTerms{}, terms...)
	raised[1] = gtradeDegen(t, "gains", "BTC", 300, 750, 0.02)
	gainsBTC := highLeverageKey{"gains-x500", "BTC"}
	gainsETH := highLeverageKey{"gains-x500", "ETH"}

	boot, view := defaultViewChanges(nil, publishHighLeverageEV(terms))
	if len(boot) != 0 {
		t.Errorf("boot = %v, want no change", boot)
	}

	passes := []struct {
		name  string
		terms []venueTerms
		want  []defaultViewChange
	}{
		{"unchanged", terms, nil},
		{"degen minimum raised to 750x", raised, []defaultViewChange{{gainsBTC, viewLeft, "cannot open at 500x, its minimum is 700x"}}},
		{"raised again", raised, nil},
		{"gains read failed", termsWithout(terms, "gains"), []defaultViewChange{{gainsETH, viewLeft, absentThisPass}}},
		{"gains read again", terms, []defaultViewChange{{gainsBTC, viewBack, ""}, {gainsETH, viewBack, ""}}},
	}
	for _, p := range passes {
		var got []defaultViewChange
		got, view = defaultViewChanges(view, publishHighLeverageEV(p.terms))
		if !reflect.DeepEqual(got, p.want) {
			t.Errorf("%s: changes = %v, want %v", p.name, got, p.want)
		}
	}
}

func TestHighLeverageEV_ProductNameFollowsPair(t *testing.T) {
	raised := gtradeDegen(t, "gains", "BTC", 300, 750, 0.02)
	standard := gainsVenue(t, stdLiqParams, 500, 0.035)
	standard.minLev = 1.1
	publishHighLeverageEV([]venueTerms{raised, standard})
	if _, ok := published("gains-x500", "BTC", "max-tp020"); !ok {
		t.Error("degen pair at 750x left the gains-x500 series")
	}
	if _, ok := published("gains-x500", "BTC", "all"); ok {
		t.Error("standard pair published under the degen product")
	}
}

func TestHighLeverageEV_PapertradeHaircutIsRead(t *testing.T) {
	read := papertradeVenue(t, ptBTCInstrument)
	richer := read
	richer.haircut.positionMultiplier *= 10
	evAt := func(v venueTerms) float64 {
		ev, _ := productsByKey([]venueTerms{v})["papertrade|BTC"].expectedResultPct(500, 0.002)
		return ev
	}
	if evAt(richer) <= evAt(read) {
		t.Errorf("a larger position multiplier should leave more of the gain: %.4f vs %.4f", evAt(richer), evAt(read))
	}
	unread := read
	unread.haircut = papertradeCurve{}
	if _, ok := productsByKey([]venueTerms{unread})["papertrade|BTC"]; ok {
		t.Error("papertrade published without its haircut curve")
	}
}

func TestDecodeLeverageTermsBody_RejectsErrorStatus(t *testing.T) {
	resp := &http.Response{StatusCode: http.StatusServiceUnavailable, Body: io.NopCloser(strings.NewReader(`{"instruments":[]}`))}
	var st struct {
		Instruments [][]json.RawMessage `json:"instruments"`
	}
	err := decodeLeverageTermsBody(resp, &st)
	if err == nil {
		t.Fatal("a 503 decoded as an empty instrument list")
	}
	if got := leverageTermsErrorLabel(err); got != "server_error" {
		t.Errorf("label = %q, want server_error", got)
	}
}

type papertradeStateRPC struct{ body string }

func (f papertradeStateRPC) RoundTrip(req *http.Request) (*http.Response, error) {
	code := http.StatusServiceUnavailable
	if req.URL.Host == "exchange.papertrade.xyz" {
		code = http.StatusOK
	}
	return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(f.body)), Request: req}, nil
}

func TestFetchPapertrade_BenchMarketsAndUnreadCurve(t *testing.T) {
	ethUnread := strings.Replace(ptETHInstrument, `"15000000000000000000000"`, `15000`, 1)
	sol := strings.Replace(ptBTCInstrument, `"BTC"`, `"SOL"`, 1)
	body := `{"instruments":[` + ptBTCInstrument + `,` + ethUnread + `,` + sol + `]}`
	parseErrors := func() float64 {
		return testutil.ToFloat64(perpCohortFetchErrors.WithLabelValues("papertrade", srcLeverageTerms, "parse"))
	}
	before := parseErrors()

	s := &LeverageTermsSource{client: &http.Client{Transport: papertradeStateRPC{body: body}}}
	terms := s.fetchPapertrade()

	var markets []string
	for _, v := range terms {
		markets = append(markets, v.market)
	}
	if strings.Join(markets, ",") != "BTC,ETH" {
		t.Fatalf("markets = %v, want BTC,ETH", markets)
	}
	if got := parseErrors(); got != before+1 {
		t.Errorf("papertrade parse errors went from %v to %v, want one more for the ETH curve", before, got)
	}
	if _, ok := productsByKey(terms)["papertrade|ETH"]; ok {
		t.Error("papertrade ETH published without its haircut curve")
	}
	if _, ok := productsByKey(terms)["papertrade|BTC"]; !ok {
		t.Error("papertrade BTC dropped with ETH")
	}
}
