package health

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
)

type Metrics struct {
	frozenThrough   *prometheus.GaugeVec
	supplyDrift     *prometheus.CounterVec
	sweepErrors     *prometheus.CounterVec
	completeThrough prometheus.Gauge
	lastPublish     prometheus.Gauge
}

func NewMetrics(reg prometheus.Registerer, chains []snapshot.ChainSlug) *Metrics {
	m := &Metrics{
		frozenThrough: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "gains_stats_chain_frozen_through_unix",
			Help: "Unix time of the end of the chain's last folded UTC day.",
		}, []string{"chain"}),
		supplyDrift: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "gains_stats_gns_supply_drift_total",
			Help: "GAINS totalSupply reads that the folded mints and burns did not explain.",
		}, []string{"chain"}),
		sweepErrors: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "gains_stats_sweep_errors_total",
			Help: "Chain sweeps that stopped on an error.",
		}, []string{"chain"}),
		completeThrough: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "gains_stats_complete_through_unix",
			Help: "Unix time of the end of the last UTC day published on every chain.",
		}),
		lastPublish: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "gains_stats_last_publish_unix",
			Help: "Unix time of the history last written to the file and served.",
		}),
	}
	reg.MustRegister(
		m.frozenThrough, m.supplyDrift, m.sweepErrors, m.completeThrough, m.lastPublish)
	for _, c := range chains {
		m.sweepErrors.WithLabelValues(string(c)).Add(0)
		m.supplyDrift.WithLabelValues(string(c)).Add(0)
	}
	return m
}

func (m *Metrics) FrozenThrough(chain snapshot.ChainSlug, dayEnd time.Time) {
	m.frozenThrough.WithLabelValues(string(chain)).Set(float64(dayEnd.Unix()))
}

func (m *Metrics) SupplyDrift(chain snapshot.ChainSlug) {
	m.supplyDrift.WithLabelValues(string(chain)).Inc()
}

func (m *Metrics) SweepError(chain snapshot.ChainSlug) {
	m.sweepErrors.WithLabelValues(string(chain)).Inc()
}

func (m *Metrics) Published(at, completeThroughEnd time.Time) {
	m.lastPublish.Set(float64(at.Unix()))
	m.completeThrough.Set(float64(completeThroughEnd.Unix()))
}
