package symbol

import (
	"strings"
	"testing"
)

func TestResolve(t *testing.T) {
	t.Parallel()
	cases := []struct {
		base  string
		want  string
		units float64
	}{
		{"BTC", "BTC", 1},
		{"XBT", "BTC", 1},
		{"kPEPE", "PEPE", 1_000},
		{"1000PEPE", "PEPE", 1_000},
		{"10000NEX", "NEX", 10_000},
		{"1000000MOG", "MOG", 1_000_000},
		{"1MBABYDOGE", "BABYDOGE", 1_000_000},
		{"1000000BABYDOGE", "BABYDOGE", 1_000_000},
		{"SHIB1000", "SHIB", 1_000},
		{"1INCH", "1INCH", 1},
		{"BROCCOLI714", "BROCCOLI", 1},
		{"KODEX200", "KODEX200", 1},
		{"LUNA2", "LUNA", 1},
		{"RNDR", "RENDER", 1},
		{"1000NEIROCTO", "NEIRO", 1_000},
		{"kNEIRO", "NEIRO", 1_000},
		{"BIANRENSHENG", "币安人生", 1},
		{"AI16Z", "AI16Z", 1},
		{"KAITO", "KAITO", 1},
		{"0G", "0G", 1},
		{"1" + strings.Repeat("0", 309) + "X", "1" + strings.Repeat("0", 309) + "X", 1},
	}
	for _, c := range cases {
		t.Run(c.base, func(t *testing.T) {
			t.Parallel()
			got := Resolve(c.base)
			if got.Symbol != c.want || got.UnitsPerContract != c.units {
				t.Fatalf("Resolve(%q) = %+v, want %s x%v", c.base, got, c.want, c.units)
			}
		})
	}
}
