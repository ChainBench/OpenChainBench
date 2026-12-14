package venue

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	hyperliquidFundingInterval   = time.Hour
	hyperliquidOpenInterestSides = 2
)

type Hyperliquid struct {
	client  *http.Client
	baseURL string
}

func NewHyperliquid(client *http.Client, baseURL string) *Hyperliquid {
	return &Hyperliquid{client: client, baseURL: baseURL}
}

func (*Hyperliquid) Name() string { return "hyperliquid" }

func (*Hyperliquid) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type hyperliquidMeta struct {
	Universe []struct {
		Name       string `json:"name"`
		IsDelisted bool   `json:"isDelisted"`
	} `json:"universe"`
}

type hyperliquidAssetCtx struct {
	Funding      string `json:"funding"`
	OpenInterest string `json:"openInterest"`
	DayNtlVlm    string `json:"dayNtlVlm"`
	MarkPx       string `json:"markPx"`
}

func (h *Hyperliquid) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var parts []json.RawMessage
	body := map[string]string{"type": "metaAndAssetCtxs"}
	if err := postJSON(ctx, h.client, h.baseURL+"/info", body, &parts); err != nil {
		return nil, err
	}
	if len(parts) != 2 {
		return nil, decodeError("metaAndAssetCtxs: %d parts, want 2", len(parts))
	}
	var meta hyperliquidMeta
	var ctxs []hyperliquidAssetCtx
	if err := json.Unmarshal(parts[0], &meta); err != nil {
		return nil, decodeError("metaAndAssetCtxs meta: %v", err)
	}
	if err := json.Unmarshal(parts[1], &ctxs); err != nil {
		return nil, decodeError("metaAndAssetCtxs contexts: %v", err)
	}
	if len(meta.Universe) != len(ctxs) {
		return nil, decodeError(
			"metaAndAssetCtxs: %d assets, %d contexts",
			len(meta.Universe),
			len(ctxs),
		)
	}
	markets := make([]snapshot.Market, 0, len(ctxs))
	for i, asset := range meta.Universe {
		if asset.IsDelisted {
			continue
		}
		m, ok, err := h.market(asset.Name, ctxs[i])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (h *Hyperliquid) market(name string, c hyperliquidAssetCtx) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: name}
	mark := n.required("markPx", c.MarkPx)
	rate := n.required("funding", c.Funding)
	bothSides := n.required("openInterest", c.OpenInterest)
	volume := nonNegative(n.optional("dayNtlVlm", c.DayNtlVlm))
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(
		listing{venue: h.Name(), venueSymbol: name, base: name},
		contractPrices{mark: mark},
	)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	oiUsd := bothSides / hyperliquidOpenInterestSides * mark
	m.OpenInterestUsd = nonNegative(&oiUsd)
	m.Volume24HUsd = volume
	m.Funding = fundingEvery(rate, hyperliquidFundingInterval, time.Time{})
	return m, true, nil
}
