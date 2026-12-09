package symbol

import (
	"regexp"
	"strconv"
	"strings"
)

type Canonical struct {
	Symbol           string
	UnitsPerContract float64
}

var (
	powerOfTenPrefix = regexp.MustCompile(`^(10{3,})([A-Z].*)$`)
	powerOfTenSuffix = regexp.MustCompile(`^([A-Z][A-Z0-9]*[A-Z])(10{3,})$`)
	millionPrefix    = regexp.MustCompile(`^1M([A-Z]{2,})$`)
	kiloPrefix       = regexp.MustCompile(`^k([A-Z0-9]{2,})$`)
)

func aliases() map[string]string {
	return map[string]string{
		"XBT":           "BTC",
		"RNDR":          "RENDER",
		"TON":           "GRAM",
		"SPX6900":       "SPX",
		"FILECOIN":      "FIL",
		"ZKSYNC":        "ZK",
		"MONAD":         "MON",
		"TRUMPOFFICIAL": "TRUMP",
		"SOONNETWORK":   "SOON",
		"OPENLEDGER":    "OPEN",
		"AEON1":         "AEON",
		"ARCSOL":        "ARC",
		"LUNA2":         "LUNA",
		"LUNANEW":       "LUNA",
		"RAYDIUM":       "RAY",
		"RAYSOL":        "RAY",
		"PUMPFUN":       "PUMP",
		"NEIROCTO":      "NEIRO",
		"BEAMX":         "BEAM",
		"DODOX":         "DODO",
		"BROCCOLI714":   "BROCCOLI",
		"DATAIP":        "DATA",
		"SOLAYER":       "LAYER",
		"MARS":          "MARSCOIN",
		"NESA":          "NES",
		"SKYAI1":        "SKYAI",
		"REDSTONE":      "RED",
		"TSTBSC":        "TST",
		"BINANCELIFE":   "币安人生",
		"BIANRENSHENG":  "币安人生",
		"WOTAMALAILE":   "我踏马来了",
	}
}

func Resolve(base string) Canonical {
	c := resolveUnits(base)
	if renamed, ok := aliases()[c.Symbol]; ok {
		c.Symbol = renamed
	}
	return c
}

func resolveUnits(base string) Canonical {
	if m := kiloPrefix.FindStringSubmatch(base); m != nil {
		return Canonical{Symbol: m[1], UnitsPerContract: 1_000}
	}
	upper := strings.ToUpper(base)
	if m := millionPrefix.FindStringSubmatch(upper); m != nil {
		return Canonical{Symbol: m[1], UnitsPerContract: 1_000_000}
	}
	if m := powerOfTenPrefix.FindStringSubmatch(upper); m != nil {
		return Canonical{Symbol: m[2], UnitsPerContract: parseUnits(m[1])}
	}
	if m := powerOfTenSuffix.FindStringSubmatch(upper); m != nil {
		return Canonical{Symbol: m[1], UnitsPerContract: parseUnits(m[2])}
	}
	return Canonical{Symbol: upper, UnitsPerContract: 1}
}

func parseUnits(digits string) float64 {
	n, err := strconv.ParseFloat(digits, 64)
	if err != nil {
		panic("symbol: regexp admitted a non-numeric multiplier " + digits)
	}
	return n
}
