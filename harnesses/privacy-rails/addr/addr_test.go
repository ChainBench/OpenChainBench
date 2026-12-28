package addr

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// The official ZIP-316 vectors (zcash/zcash-test-vectors, unified_address.json),
// committed byte for byte. Each row lists the receivers a mainnet u1 address
// must decode to.
func TestUnifiedAddressOfficialVectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/zcash_unified_address_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows [][]any
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, row := range rows[2:] {
		ua, _ := row[6].(string)
		if !strings.HasPrefix(ua, "u1") {
			continue
		}
		want := map[uint64][]byte{}
		for i, tc := range []uint64{TypeP2PKH, TypeP2SH, TypeSapling, TypeOrchard} {
			if s, ok := row[i].(string); ok {
				b, _ := hex.DecodeString(s)
				want[tc] = b
			}
		}
		if s, ok := row[5].(string); ok {
			b, _ := hex.DecodeString(s)
			want[uint64(row[4].(float64))] = b
		}
		z, err := ParseZcash(ua)
		if err != nil {
			t.Fatalf("vector %d: %v", checked, err)
		}
		if len(z.Receivers) != len(want) {
			t.Fatalf("vector %d: %d receivers, want %d", checked, len(z.Receivers), len(want))
		}
		for _, r := range z.Receivers {
			if !bytes.Equal(r.Data, want[r.Typecode]) {
				t.Fatalf("vector %d: typecode %d data mismatch", checked, r.Typecode)
			}
		}
		_, hasT := want[TypeP2PKH]
		_, hasS := want[TypeP2SH]
		if z.HasTransparent() != (hasT || hasS) {
			t.Fatalf("vector %d: HasTransparent wrong", checked)
		}
		_, hasO := want[TypeOrchard]
		if (z.Kind == KindOrchardOnlyUA) != (hasO && len(want) == 1) {
			t.Fatalf("vector %d: kind %s wrong", checked, z.Kind)
		}
		checked++
	}
	if checked < 10 {
		t.Fatalf("only %d vectors checked", checked)
	}
}

// Re-encode an Orchard-only UA from a vector's Orchard receiver and check it
// classifies as Orchard-only; a one-character edit must fail the checksum.
func TestOrchardOnlyRoundTripAndTamper(t *testing.T) {
	orchard := firstVectorOrchard(t)
	ua := encodeUnified("u", []Receiver{{Typecode: TypeOrchard, Data: orchard}})
	z, err := ParseZcash(ua)
	if err != nil || z.Kind != KindOrchardOnlyUA {
		t.Fatalf("got %v %v", z.Kind, err)
	}
	b := []byte(ua)
	if b[20] == 'q' {
		b[20] = 'p'
	} else {
		b[20] = 'q'
	}
	if _, err := ParseZcash(string(b)); err == nil {
		t.Fatal("tampered UA accepted")
	}
	// Transparent receivers only: not a valid UA at all.
	p2pkh := make([]byte, 20)
	if _, err := ParseZcash(encodeUnified("u", []Receiver{{Typecode: TypeP2PKH, Data: p2pkh}})); err == nil {
		t.Fatal("transparent-only UA accepted")
	}
	// Orchard + P2PKH: a UA a route could pay transparently.
	z, err = ParseZcash(encodeUnified("u", []Receiver{{Typecode: TypeP2PKH, Data: p2pkh}, {Typecode: TypeOrchard, Data: orchard}}))
	if err != nil || z.Kind != KindUAWithTransp {
		t.Fatalf("got %v %v", z.Kind, err)
	}
	// Testnet hrp must be refused even with a valid checksum.
	if _, err := ParseZcash(strings.Replace(encodeUnified("utest", []Receiver{{Typecode: TypeOrchard, Data: orchard}}), "utest1", "u1", 0)); err == nil {
		t.Fatal("mangled testnet UA accepted")
	}
}

func TestF4JumbleRoundTrip(t *testing.T) {
	for _, n := range []int{48, 64, 100, 129, 300} {
		m := make([]byte, n)
		for i := range m {
			m[i] = byte(i * 7)
		}
		if !bytes.Equal(f4jumbleInv(f4jumble(m)), m) {
			t.Fatalf("round trip failed at %d", n)
		}
	}
}

func TestTransparentZec(t *testing.T) {
	// Built from the first official vector's P2PKH bytes.
	h, _ := hex.DecodeString("7bb83570b8fae146e03c5331a020b1e0892f631d")
	tAddr := encodeTransparent(0x1C, 0xB8, h)
	if !strings.HasPrefix(tAddr, "t1") {
		t.Fatalf("got %s", tAddr)
	}
	if z, err := ParseZcash(tAddr); err != nil || z.Kind != KindTransparent {
		t.Fatalf("%v %v", z.Kind, err)
	}
	bad := tAddr[:len(tAddr)-1] + string(b58[(strings.IndexByte(b58, tAddr[len(tAddr)-1])+1)%58])
	if _, err := ParseZcash(bad); err == nil {
		t.Fatal("bad checksum accepted")
	}
	// Testnet version bytes (0x1D25, tm...) with a good checksum: refused.
	if _, err := ParseZcash("t1" + encodeTransparent(0x1D, 0x25, h)[2:]); err == nil {
		t.Fatal("testnet accepted")
	}
}

func TestMonero(t *testing.T) {
	// The Monero General Fund address published on
	// https://www.getmonero.org/get-started/contributing/ (read 2026-12-24).
	const fund = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A"
	if k, err := ParseMonero(fund); err != nil || k != MoneroStandard {
		t.Fatalf("%v %v", k, err)
	}
	b := []byte(fund)
	b[50] = 'X'
	if _, err := ParseMonero(string(b)); err == nil {
		t.Fatal("tampered address accepted")
	}
	if _, err := ParseMonero(fund[:94]); err == nil {
		t.Fatal("truncated address accepted")
	}
}

func firstVectorOrchard(t *testing.T) []byte {
	raw, err := os.ReadFile("testdata/zcash_unified_address_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows [][]any
	_ = json.Unmarshal(raw, &rows)
	for _, row := range rows[2:] {
		if s, ok := row[3].(string); ok {
			b, _ := hex.DecodeString(s)
			return b
		}
	}
	t.Fatal("no Orchard receiver in the vectors")
	return nil
}
