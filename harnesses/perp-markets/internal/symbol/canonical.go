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

func Resolve(base string) Canonical {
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
	return Canonical{Symbol: alias(upper), UnitsPerContract: 1}
}

func alias(symbol string) string {
	switch symbol {
	case "XBT":
		return "BTC"
	default:
		return symbol
	}
}

func parseUnits(digits string) float64 {
	n, err := strconv.ParseFloat(digits, 64)
	if err != nil {
		panic("symbol: regexp admitted a non-numeric multiplier " + digits)
	}
	return n
}
