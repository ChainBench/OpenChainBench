package venue

import (
	"context"
	"net/http"
	"slices"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const asterPrelaunchTag = "pre-launch"

type Aster struct {
	client  *http.Client
	baseURL string
}

func NewAster(client *http.Client, baseURL string) *Aster {
	return &Aster{client: client, baseURL: baseURL}
}

func (*Aster) Name() string { return "aster" }

func (*Aster) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

func (a *Aster) Markets(ctx context.Context) ([]snapshot.Market, error) {
	board, err := fetchBinanceBoard(ctx, a.client, a.baseURL)
	if err != nil {
		return nil, err
	}
	return board.markets(a.Name(), asterListed)
}

func asterListed(s binanceSymbol) bool {
	return s.usdtPerpetual() && !slices.Contains(s.UnderlyingSubType, asterPrelaunchTag)
}
