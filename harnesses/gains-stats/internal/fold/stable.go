package fold

import "strings"

func IsStable(symbol string) bool {
	switch strings.ToUpper(symbol) {
	case "DAI", "USDC", "USDM":
		return true
	}
	return false
}
