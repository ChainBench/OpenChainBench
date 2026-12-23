package main

import (
	"testing"
	"time"
)

const (
	nanoAcct = "nano_1natrium1o3z5519ifou7xii8crpxpk8y65qmkih8e8bpsjri651oza8imdd"
	nanoPrev = "991CF190094C00F0B68E2E5F75F6BEE95A2E0BD93CEAA4A6734DB9F19B728948"
)

func nanoUnconfirmed(timeMs string) []byte {
	return []byte(`{"topic":"new_unconfirmed_block","time":"` + timeMs + `","message":{"type":"state","account":"` + nanoAcct + `","previous":"` + nanoPrev + `","representative":"` + nanoAcct + `","balance":"1","link":"0","signature":"00","work":"00","subtype":"send"}}`)
}

func nanoConfirmed(timeMs, kind string) []byte {
	return []byte(`{"topic":"confirmation","time":"` + timeMs + `","message":{"account":"` + nanoAcct + `","amount":"1","hash":"AB","confirmation_type":"` + kind + `","block":{"type":"state","account":"` + nanoAcct + `","previous":"` + nanoPrev + `","subtype":"send"}}}`)
}

func TestNanoStatePairsOnNodeClock(t *testing.T) {
	st := newNanoState()
	arrival := time.Unix(2_000_000_000, 0) // far from the node times: must not be used
	if _, ok := st.observe(nanoUnconfirmed("1790000000000"), arrival); ok {
		t.Fatal("an unconfirmed block alone is not a sample")
	}
	lag, ok := st.observe(nanoConfirmed("1790000000312", "active_quorum"), arrival)
	if !ok || lag != 312*time.Millisecond {
		t.Fatalf("want 312ms from the node's two timestamps, got %v ok=%v", lag, ok)
	}
	if _, ok := st.observe(nanoConfirmed("1790000000400", "active_quorum"), arrival); ok {
		t.Fatal("a block is timed once")
	}
}

func TestNanoStateSkips(t *testing.T) {
	st := newNanoState()
	now := time.Unix(1_790_000_000, 0)
	if _, ok := st.observe(nanoConfirmed("1790000000312", "active_quorum"), now); ok {
		t.Fatal("confirmation without an earlier sighting must not be timed")
	}
	st.observe(nanoUnconfirmed("1790000000000"), now)
	if _, ok := st.observe(nanoConfirmed("1790000000312", "inactive"), now); ok {
		t.Fatal("inactive (dependent) confirmations are not timed")
	}
	st = newNanoState()
	st.observe(nanoUnconfirmed("1790000000000"), now)
	if _, ok := st.observe(nanoConfirmed("1790000099000", "active_quorum"), now); ok {
		t.Fatal("over 60 s is dropped")
	}
	if _, ok := st.observe([]byte(`{"ack":"subscribe"}`), now); ok {
		t.Fatal("acks are ignored")
	}
}

func TestNanoStateArrivalFallback(t *testing.T) {
	st := newNanoState()
	t0 := time.Unix(1_790_000_000, 0)
	st.observe([]byte(`{"topic":"new_unconfirmed_block","message":{"account":"`+nanoAcct+`","previous":"`+nanoPrev+`"}}`), t0)
	lag, ok := st.observe([]byte(`{"topic":"confirmation","message":{"confirmation_type":"active_quorum","block":{"account":"`+nanoAcct+`","previous":"`+nanoPrev+`"}}}`), t0.Add(250*time.Millisecond))
	if !ok || lag != 250*time.Millisecond {
		t.Fatalf("without node time the arrival clock is used, got %v ok=%v", lag, ok)
	}
}
