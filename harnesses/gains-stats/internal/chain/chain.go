package chain

import (
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

type Chain struct {
	Slug        snapshot.ChainSlug
	Name        string
	ID          int64
	RPCURL      string
	Diamond     common.Address
	Bridge      common.Address
	FirstDay    utcday.Day
	LogWindow   uint64
	ReorgMargin time.Duration
}

const (
	defaultReorgMargin  = 2 * time.Hour
	arbitrumReorgMargin = 30 * time.Minute
)

func defaults() []Chain {
	feesProcessedStart := utcday.MustParse("2025-08-04")
	return []Chain{
		{
			Slug:        snapshot.ChainSlugArbitrum,
			Name:        "Arbitrum",
			ID:          42161,
			RPCURL:      "https://arb1.arbitrum.io/rpc",
			Diamond:     common.HexToAddress("0xFF162c694eAA571f685030649814282eA457f169"),
			Bridge:      common.HexToAddress("0x01cAaaA682Ceba8cd6c02f93BB1393fB415fA5e2"),
			FirstDay:    feesProcessedStart,
			LogWindow:   100_000,
			ReorgMargin: arbitrumReorgMargin,
		},
		{
			Slug:        snapshot.ChainSlugPolygon,
			Name:        "Polygon",
			ID:          137,
			RPCURL:      "https://polygon.gateway.tenderly.co",
			Diamond:     common.HexToAddress("0x209A9A01980377916851af2cA075C2b170452018"),
			Bridge:      common.HexToAddress("0xDF774A4F3EA5095535f5B8f5b9149caF90FF75Bd"),
			FirstDay:    feesProcessedStart,
			LogWindow:   10_000,
			ReorgMargin: defaultReorgMargin,
		},
		{
			Slug:        snapshot.ChainSlugBase,
			Name:        "Base",
			ID:          8453,
			RPCURL:      "https://base.gateway.tenderly.co",
			Diamond:     common.HexToAddress("0x6cD5aC19a07518A8092eEFfDA4f1174C72704eeb"),
			Bridge:      common.HexToAddress("0x1671e2265CbBB3f13dFbbf76661cBc19d82143a9"),
			FirstDay:    feesProcessedStart,
			LogWindow:   10_000,
			ReorgMargin: defaultReorgMargin,
		},
		{
			Slug:        snapshot.ChainSlugMegaeth,
			Name:        "MegaETH",
			ID:          4326,
			RPCURL:      "https://mainnet.megaeth.com/rpc",
			Diamond:     common.HexToAddress("0x2D5B1ba6E2093a5b927Fe5bF8C049B107de31eaF"),
			Bridge:      common.HexToAddress("0xEB24C00442Fd95d18AC8F62d498BEF5e167e1a54"),
			FirstDay:    utcday.MustParse("2026-02-09"),
			LogWindow:   100_000,
			ReorgMargin: defaultReorgMargin,
		},
		{
			Slug:        snapshot.ChainSlugApechain,
			Name:        "ApeChain",
			ID:          33139,
			RPCURL:      "https://rpc.apechain.com/http",
			Diamond:     common.HexToAddress("0x2BE5D7058AdBa14Bc38E4A83E94A81f7491b0163"),
			Bridge:      common.HexToAddress("0xa16e00C26786B9861b3e105296197eA0f891c879"),
			FirstDay:    feesProcessedStart,
			LogWindow:   100_000,
			ReorgMargin: defaultReorgMargin,
		},
	}
}

func All(getenv func(string) string) []Chain {
	out := defaults()
	for i := range out {
		key := "GAINS_RPC_" + strings.ToUpper(string(out[i].Slug))
		if url := getenv(key); url != "" {
			out[i].RPCURL = url
		}
	}
	return out
}

func FirstDay(chains []Chain) utcday.Day {
	first := chains[0].FirstDay
	for _, c := range chains[1:] {
		if c.FirstDay.Before(first) {
			first = c.FirstDay
		}
	}
	return first
}
