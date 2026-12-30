package main

import "testing"

func TestParseBebopV3Quote(t *testing.T) {
	r := parseBebopV3([]byte(`{"status":"SIG_SUCCESS","buyTokens":{"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48":{"amount":"466850918"}},"tx":{"gas":120000,"gasPrice":"1000000000"}}`))
	if r.kind != bebopOK || r.amount != "466850918" {
		t.Fatalf("got %+v", r)
	}
}

func TestParseBebopV3InsufficientLiquidityIsNoRoute(t *testing.T) {
	r := parseBebopV3([]byte(`{"error":{"errorCode":102,"message":"InsufficientLiquidity: ..."}}`))
	if r.kind != bebopNoRoute {
		t.Fatalf("got %+v", r)
	}
}

func TestParseBebopV3OtherErrorIsNotASuccess(t *testing.T) {
	r := parseBebopV3([]byte(`{"error":{"errorCode":500,"message":"UnknownError: UnknownError"}}`))
	if r.kind != bebopAPIError {
		t.Fatalf("got %+v", r)
	}
}

func TestParseBebopV3ZeroOutIsNoRoute(t *testing.T) {
	r := parseBebopV3([]byte(`{"buyTokens":{"0xabc":{"amount":"0"}}}`))
	if r.kind != bebopNoRoute {
		t.Fatalf("got %+v", r)
	}
}
