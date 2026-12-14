package health

import (
	"github.com/prometheus/client_golang/prometheus"

	"github.com/mobula/perp-markets/internal/snapshot"
)

type Metrics struct {
	markets     *prometheus.GaugeVec
	lastSuccess *prometheus.GaugeVec
	stale       *prometheus.GaugeVec
	filtered    *prometheus.GaugeVec
	fetchErrors *prometheus.CounterVec
	lastPublish prometheus.Gauge
}

func fetchErrorCodes() []snapshot.FetchErrorCode {
	return []snapshot.FetchErrorCode{
		snapshot.FetchErrorCodeRateLimited,
		snapshot.FetchErrorCodeTimeout,
		snapshot.FetchErrorCodeUpstreamStatus,
		snapshot.FetchErrorCodeDecode,
		snapshot.FetchErrorCodeUnreachable,
	}
}

func NewMetrics(reg prometheus.Registerer, venues []string) *Metrics {
	m := &Metrics{
		markets: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "perp_markets_venue_markets",
			Help: "Markets the venue contributes to the published snapshot.",
		}, []string{"venue"}),
		lastSuccess: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "perp_markets_venue_last_success_unix",
			Help: "Unix time of the venue's last successful read.",
		}, []string{"venue"}),
		stale: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "perp_markets_venue_stale",
			Help: "1 when the venue's rows are older than the stale window or missing.",
		}, []string{"venue"}),
		filtered: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "perp_markets_venue_filtered_markets",
			Help: "Markets left out: no fresh reference venue lists the symbol near their mark.",
		}, []string{"venue"}),
		fetchErrors: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "perp_markets_fetch_errors_total",
			Help: "Failed venue reads by error code.",
		}, []string{"venue", "code"}),
		lastPublish: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "perp_markets_last_publish_unix",
			Help: "Unix time of the snapshot last written to the file and served.",
		}),
	}
	reg.MustRegister(m.markets, m.lastSuccess, m.stale, m.filtered, m.fetchErrors, m.lastPublish)
	for _, venue := range venues {
		for _, code := range fetchErrorCodes() {
			m.fetchErrors.WithLabelValues(venue, string(code)).Add(0)
		}
	}
	return m
}

func (m *Metrics) FetchFailed(venue string, code snapshot.FetchErrorCode) {
	m.fetchErrors.WithLabelValues(venue, string(code)).Inc()
}

func (m *Metrics) Observe(s snapshot.Snapshot, filtered map[string]int) {
	m.lastPublish.Set(float64(s.GeneratedAt.Unix()))
	counts := make(map[string]int, len(s.Venues))
	for _, market := range s.Markets {
		counts[market.Venue]++
	}
	for _, v := range s.Venues {
		m.markets.WithLabelValues(v.Venue).Set(float64(counts[v.Venue]))
		m.stale.WithLabelValues(v.Venue).Set(boolGauge(v.Stale))
		if v.AsOf != nil {
			m.lastSuccess.WithLabelValues(v.Venue).Set(float64(v.AsOf.Unix()))
		}
	}
	for venue, markets := range filtered {
		m.filtered.WithLabelValues(venue).Set(float64(markets))
	}
}

func boolGauge(b bool) float64 {
	if b {
		return 1
	}
	return 0
}
