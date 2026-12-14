package venuetest

import "net/http"

func Fixture(r *http.Request) string {
	switch r.URL.Path {
	case "/info":
		if r.Method != http.MethodPost {
			return ""
		}
		return "hyperliquid_meta_and_asset_ctxs.json"
	case "/v5/market/instruments-info":
		if r.URL.Query().Get("cursor") == "page2" {
			return "bybit_instruments_page2.json"
		}
		return "bybit_instruments_page1.json"
	case "/v5/market/tickers":
		return "bybit_tickers.json"
	case "/fapi/v1/exchangeInfo":
		return "binance_exchange_info.json"
	case "/fapi/v1/premiumIndex":
		return "binance_premium_index.json"
	case "/fapi/v1/fundingInfo":
		return "binance_funding_info.json"
	case "/fapi/v1/ticker/24hr":
		return "binance_ticker_24hr.json"
	case "/fapi/v1/ticker/bookTicker":
		return "binance_book_ticker.json"
	case "/api/v1/orderBookDetails":
		return "lighter_order_book_details.json"
	case "/api/v1/funding-rates":
		return "lighter_funding_rates.json"
	}
	return ""
}
