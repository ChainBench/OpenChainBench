package venuetest

import "net/http"

var fixtures = map[string]string{
	"/fapi/v1/exchangeInfo":      "binance_exchange_info.json",
	"/fapi/v1/premiumIndex":      "binance_premium_index.json",
	"/fapi/v1/fundingInfo":       "binance_funding_info.json",
	"/fapi/v1/ticker/24hr":       "binance_ticker_24hr.json",
	"/fapi/v1/ticker/bookTicker": "binance_book_ticker.json",
	"/v5/market/tickers":         "bybit_tickers.json",
	"/api/v1/orderBookDetails":   "lighter_order_book_details.json",
	"/api/v1/funding-rates":      "lighter_funding_rates.json",
}

func Fixture(r *http.Request) string {
	switch {
	case r.URL.Path == "/info":
		if r.Method != http.MethodPost {
			return ""
		}
		return "hyperliquid_meta_and_asset_ctxs.json"
	case r.URL.Path == "/v5/market/instruments-info" && r.URL.Query().Get("cursor") == "page2":
		return "bybit_instruments_page2.json"
	case r.URL.Path == "/v5/market/instruments-info":
		return "bybit_instruments_page1.json"
	}
	return fixtures[r.URL.Path]
}
