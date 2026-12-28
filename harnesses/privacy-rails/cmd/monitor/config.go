package main

import (
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"privacy-rails/addr"
)

// Config is read from the environment only. Test destinations are
// configuration, never code: they are read-only receive addresses used to
// ask a route "would you pay this?", and no probe ever moves funds to them.
type Config struct {
	Region            string
	MetricsAddr       string
	Tick              time.Duration
	Amounts           []float64
	AddressProbeEvery int
	OnlyRoutes        map[string]bool

	ZecOrchardOnly       string
	ZecTransparent       string
	ZecUAWithTransparent string
	ZecSaplingOnly       string
	XmrDestination       string
	BtcRefund            string
	EvmDestination       string

	OneClickJWT string // optional partner key; without it 1Click adds its own fee

	zecChecksOK bool
	xmrChecksOK bool
}

func env(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

func loadConfig() (*Config, error) {
	c := &Config{
		Region:               env("MONITOR_REGION", "local"),
		MetricsAddr:          env("METRICS_ADDR", ":2112"),
		ZecOrchardOnly:       env("ZEC_ORCHARD_ONLY", ""),
		ZecTransparent:       env("ZEC_TRANSPARENT", ""),
		ZecUAWithTransparent: env("ZEC_UA_WITH_TRANSPARENT", ""),
		ZecSaplingOnly:       env("ZEC_SAPLING_ONLY", ""),
		XmrDestination:       env("XMR_DESTINATION", ""),
		BtcRefund:            env("BTC_REFUND", ""),
		EvmDestination:       env("EVM_DESTINATION", ""),
		OneClickJWT:          env("NEAR_1CLICK_JWT", ""),
	}
	tick, err := strconv.Atoi(env("TICK_SECONDS", "600"))
	if err != nil || tick < 60 {
		return nil, errors.New("TICK_SECONDS must be an integer >= 60")
	}
	c.Tick = time.Duration(tick) * time.Second
	every, err := strconv.Atoi(env("ADDRESS_PROBE_EVERY", "6"))
	if err != nil || every < 1 {
		return nil, errors.New("ADDRESS_PROBE_EVERY must be an integer >= 1")
	}
	c.AddressProbeEvery = every
	for _, s := range strings.Split(env("AMOUNTS_USD", "25,100,1000,10000"), ",") {
		v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
		if err != nil || v <= 0 {
			return nil, fmt.Errorf("AMOUNTS_USD: bad value %q", s)
		}
		c.Amounts = append(c.Amounts, v)
	}
	if len(c.Amounts) > 6 {
		return nil, errors.New("AMOUNTS_USD: at most 6 rungs (label cardinality)")
	}
	if v := env("ROUTES", ""); v != "" {
		c.OnlyRoutes = map[string]bool{}
		for _, r := range strings.Split(v, ",") {
			c.OnlyRoutes[strings.TrimSpace(r)] = true
		}
	}
	return c, nil
}

var (
	evmRe = regexp.MustCompile(`^0x[0-9a-fA-F]{40}$`)
)

// verifyDestinations runs once at startup. Each destination must parse AND be
// the kind its variable claims. The Orchard-only destination in particular
// must decode to exactly one Orchard receiver: a unified address with a
// transparent receiver inside it would let a route "accept" it and pay the
// transparent part, which is the mistake the previous version of this bench
// made.
func verifyDestinations(c *Config) {
	check := func(kind string, ok bool, why string) bool {
		addressCheck.WithLabelValues(kind).Set(boolGauge(ok))
		if !ok {
			logf("address check FAILED for %s: %s", kind, why)
		}
		return ok
	}
	zecKind := func(s string, want addr.Kind) (bool, string) {
		if s == "" {
			return false, "not configured"
		}
		z, err := addr.ParseZcash(s)
		if err != nil {
			return false, err.Error()
		}
		if z.Kind != want {
			return false, fmt.Sprintf("decodes as %s, want %s", z.Kind, want)
		}
		return true, ""
	}
	okO, why := zecKind(c.ZecOrchardOnly, addr.KindOrchardOnlyUA)
	okO = check("zec_orchard_only_ua", okO, why)
	okT, why := zecKind(c.ZecTransparent, addr.KindTransparent)
	okT = check("zec_transparent", okT, why)
	// The two extra controls are optional; a configured one must be right.
	if c.ZecUAWithTransparent != "" {
		ok, why := zecKind(c.ZecUAWithTransparent, addr.KindUAWithTransp)
		if !check("zec_ua_with_transparent", ok, why) {
			c.ZecUAWithTransparent = ""
		}
	}
	if c.ZecSaplingOnly != "" {
		ok, why := zecKind(c.ZecSaplingOnly, addr.KindSaplingOnly)
		if !check("zec_sapling_only", ok, why) {
			c.ZecSaplingOnly = ""
		}
	}
	c.zecChecksOK = okO && okT

	okX := false
	if c.XmrDestination != "" {
		k, err := addr.ParseMonero(c.XmrDestination)
		okX = err == nil && k == addr.MoneroStandard
		why := "not a standard mainnet address"
		if err != nil {
			why = err.Error()
		}
		okX = check("xmr_destination", okX, why)
	} else {
		check("xmr_destination", false, "not configured")
	}
	okB := false
	if c.BtcRefund != "" {
		err := addr.CheckBitcoin(c.BtcRefund)
		why := ""
		if err != nil {
			why = err.Error()
		}
		okB = check("btc_refund", err == nil, why)
	} else {
		check("btc_refund", false, "not configured")
	}
	c.xmrChecksOK = okX && okB
	if c.EvmDestination != "" {
		check("evm_destination", evmRe.MatchString(c.EvmDestination), "not 0x + 40 hex")
	}
}
