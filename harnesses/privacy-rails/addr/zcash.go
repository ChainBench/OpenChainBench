// Package addr verifies the test destinations the harness hands to a route,
// before any route sees them.
//
// The previous privacy harness learned this the hard way: three attempts at
// a shielded-payout verdict were voided because the address string was
// remembered or rebuilt rather than read, its checksum failed, and the route
// refused BOTH the shielded and the transparent probe. Two identical
// refusals say nothing about the route; they say the prober is broken.
//
// A checksum alone is not enough for Zcash either. A unified address can
// carry a transparent receiver next to its shielded ones, and a route that
// "accepts" it may simply pay the transparent part. So a unified address is
// decoded down to its receiver list (ZIP-316: bech32m, then F4Jumble
// inverted, then the padding and the typecode/length items checked), and the
// harness's Orchard-only destination must decode to exactly one Orchard
// receiver and nothing else.
package addr

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"

	"github.com/dchest/blake2b"
)

// Receiver typecodes from ZIP-316.
const (
	TypeP2PKH   = 0x00
	TypeP2SH    = 0x01
	TypeSapling = 0x02
	TypeOrchard = 0x03
)

// Kind is what a Zcash destination string turned out to be.
type Kind string

const (
	KindTransparent     Kind = "transparent"         // t1 / t3, base58check
	KindSaplingOnly     Kind = "sapling_only"        // zs1, bech32
	KindOrchardOnlyUA   Kind = "orchard_only_ua"     // u1 with one Orchard receiver and nothing else
	KindUAWithTransp    Kind = "ua_with_transparent" // u1 carrying a P2PKH or P2SH receiver
	KindUAShieldedMixed Kind = "ua_shielded_mixed"   // u1, shielded receivers only, not Orchard-only
)

// Receiver is one item of a decoded unified address.
type Receiver struct {
	Typecode uint64
	Data     []byte
}

// ZcashAddress is a verified destination.
type ZcashAddress struct {
	Raw       string
	Kind      Kind
	Receivers []Receiver // unified addresses only
}

// HasTransparent reports whether any part of the address is transparent.
func (z ZcashAddress) HasTransparent() bool {
	if z.Kind == KindTransparent {
		return true
	}
	for _, r := range z.Receivers {
		if r.Typecode == TypeP2PKH || r.Typecode == TypeP2SH {
			return true
		}
	}
	return false
}

// ParseZcash verifies a mainnet Zcash address and classifies it. Testnet
// prefixes are refused: a route would quote them and the quote would mean
// nothing.
func ParseZcash(s string) (ZcashAddress, error) {
	s = strings.TrimSpace(s)
	switch {
	case strings.HasPrefix(s, "t1") || strings.HasPrefix(s, "t3"):
		if err := checkTransparentZec(s); err != nil {
			return ZcashAddress{}, err
		}
		return ZcashAddress{Raw: s, Kind: KindTransparent}, nil
	case strings.HasPrefix(s, "zs1"):
		hrp, data, enc, err := bech32Decode(s, 90)
		if err != nil {
			return ZcashAddress{}, fmt.Errorf("sapling address: %w", err)
		}
		if enc != encBech32 || hrp != "zs" {
			return ZcashAddress{}, errors.New("sapling address: want bech32 with hrp zs")
		}
		b, err := convertBits(data, 5, 8, false)
		if err != nil {
			return ZcashAddress{}, fmt.Errorf("sapling address: %w", err)
		}
		if len(b) != 43 {
			return ZcashAddress{}, fmt.Errorf("sapling address: payload is %d bytes, want 43", len(b))
		}
		return ZcashAddress{Raw: s, Kind: KindSaplingOnly}, nil
	case strings.HasPrefix(s, "u1"):
		recv, err := decodeUnified(s, "u")
		if err != nil {
			return ZcashAddress{}, err
		}
		z := ZcashAddress{Raw: s, Receivers: recv}
		switch {
		case z.HasTransparent():
			z.Kind = KindUAWithTransp
		case len(recv) == 1 && recv[0].Typecode == TypeOrchard:
			z.Kind = KindOrchardOnlyUA
		default:
			z.Kind = KindUAShieldedMixed
		}
		return z, nil
	}
	return ZcashAddress{}, errors.New("not a mainnet Zcash address (want t1, t3, zs1 or u1)")
}

// checkTransparentZec verifies base58check and the two-byte version prefix:
// 0x1CB8 for P2PKH (t1), 0x1CBD for P2SH (t3).
func checkTransparentZec(s string) error {
	raw, err := base58Decode(s)
	if err != nil {
		return err
	}
	if len(raw) != 26 {
		return fmt.Errorf("transparent address: %d bytes, want 26", len(raw))
	}
	body, chk := raw[:22], raw[22:]
	first := sha256.Sum256(body)
	second := sha256.Sum256(first[:])
	for i := 0; i < 4; i++ {
		if second[i] != chk[i] {
			return errors.New("transparent address: base58check checksum mismatch")
		}
	}
	if body[0] != 0x1C || (body[1] != 0xB8 && body[1] != 0xBD) {
		return fmt.Errorf("transparent address: version %02x%02x is not mainnet t1/t3", body[0], body[1])
	}
	return nil
}

// decodeUnified implements ZIP-316 decoding: bech32m with no length limit,
// F4Jumble inverted, 16 bytes of padding that must equal the HRP
// zero-padded, then (typecode, length, data) items with compactSize ints.
func decodeUnified(s, wantHRP string) ([]Receiver, error) {
	hrp, data, enc, err := bech32Decode(s, -1)
	if err != nil {
		return nil, fmt.Errorf("unified address: %w", err)
	}
	if enc != encBech32m {
		return nil, errors.New("unified address: checksum is not bech32m")
	}
	if hrp != wantHRP {
		return nil, fmt.Errorf("unified address: hrp %q, want %q", hrp, wantHRP)
	}
	jumbled, err := convertBits(data, 5, 8, false)
	if err != nil {
		return nil, fmt.Errorf("unified address: %w", err)
	}
	if len(jumbled) < 48 || len(jumbled) > 4194368 {
		return nil, fmt.Errorf("unified address: %d bytes is outside F4Jumble's range", len(jumbled))
	}
	raw := f4jumbleInv(jumbled)
	pad := raw[len(raw)-16:]
	want := make([]byte, 16)
	copy(want, hrp)
	for i := range pad {
		if pad[i] != want[i] {
			return nil, errors.New("unified address: padding does not match the hrp")
		}
	}
	raw = raw[:len(raw)-16]
	var out []Receiver
	seen := map[uint64]bool{}
	for len(raw) > 0 {
		tc, n, err := readCompactSize(raw)
		if err != nil {
			return nil, fmt.Errorf("unified address typecode: %w", err)
		}
		raw = raw[n:]
		ln, n, err := readCompactSize(raw)
		if err != nil {
			return nil, fmt.Errorf("unified address length: %w", err)
		}
		raw = raw[n:]
		if uint64(len(raw)) < ln {
			return nil, errors.New("unified address: item runs past the end")
		}
		if seen[tc] {
			return nil, fmt.Errorf("unified address: typecode %d appears twice", tc)
		}
		seen[tc] = true
		if want, ok := receiverLen[tc]; ok && uint64(want) != ln {
			return nil, fmt.Errorf("unified address: typecode %d is %d bytes, want %d", tc, ln, want)
		}
		out = append(out, Receiver{Typecode: tc, Data: append([]byte(nil), raw[:ln]...)})
		raw = raw[ln:]
	}
	if seen[TypeP2PKH] && seen[TypeP2SH] {
		return nil, errors.New("unified address: both P2PKH and P2SH receivers")
	}
	shielded := false
	for _, r := range out {
		if r.Typecode != TypeP2PKH && r.Typecode != TypeP2SH {
			shielded = true
		}
	}
	if !shielded {
		return nil, errors.New("unified address: no shielded receiver")
	}
	return out, nil
}

var receiverLen = map[uint64]int{TypeP2PKH: 20, TypeP2SH: 20, TypeSapling: 43, TypeOrchard: 43}

func readCompactSize(b []byte) (uint64, int, error) {
	if len(b) == 0 {
		return 0, 0, errors.New("truncated")
	}
	switch b[0] {
	case 0xfd:
		if len(b) < 3 {
			return 0, 0, errors.New("truncated")
		}
		v := uint64(b[1]) | uint64(b[2])<<8
		if v < 0xfd {
			return 0, 0, errors.New("non-canonical compactSize")
		}
		return v, 3, nil
	case 0xfe:
		if len(b) < 5 {
			return 0, 0, errors.New("truncated")
		}
		v := uint64(b[1]) | uint64(b[2])<<8 | uint64(b[3])<<16 | uint64(b[4])<<24
		if v <= 0xffff {
			return 0, 0, errors.New("non-canonical compactSize")
		}
		return v, 5, nil
	case 0xff:
		return 0, 0, errors.New("compactSize too large")
	}
	return uint64(b[0]), 1, nil
}

// --- F4Jumble (ZIP-316) ---

func f4hash(i byte, u []byte, outLen int) []byte {
	person := append([]byte("UA_F4Jumble_H"), i, 0, 0)
	h, err := blake2b.New(&blake2b.Config{Size: uint8(outLen), Person: person})
	if err != nil {
		panic(err)
	}
	h.Write(u)
	return h.Sum(nil)
}

func f4g(i byte, u []byte, outLen int) []byte {
	out := make([]byte, 0, outLen+64)
	for j := 0; len(out) < outLen; j++ {
		person := append([]byte("UA_F4Jumble_G"), i, byte(j), byte(j>>8))
		h, err := blake2b.New(&blake2b.Config{Size: 64, Person: person})
		if err != nil {
			panic(err)
		}
		h.Write(u)
		out = h.Sum(out)
	}
	return out[:outLen]
}

func xorInto(dst, src []byte) {
	for i := range dst {
		dst[i] ^= src[i]
	}
}

func splitLen(n int) int {
	l := n / 2
	if l > 64 {
		l = 64
	}
	return l
}

// f4jumble is the forward direction, used only by the tests to round-trip.
func f4jumble(m []byte) []byte {
	lL := splitLen(len(m))
	a := append([]byte(nil), m[:lL]...)
	b := append([]byte(nil), m[lL:]...)
	xorInto(b, f4g(0, a, len(b)))
	xorInto(a, f4hash(0, b, lL))
	xorInto(b, f4g(1, a, len(b)))
	xorInto(a, f4hash(1, b, lL))
	return append(a, b...)
}

func f4jumbleInv(m []byte) []byte {
	lL := splitLen(len(m))
	c := append([]byte(nil), m[:lL]...)
	d := append([]byte(nil), m[lL:]...)
	xorInto(c, f4hash(1, d, lL))
	xorInto(d, f4g(1, c, len(d)))
	xorInto(c, f4hash(0, d, lL))
	xorInto(d, f4g(0, c, len(d)))
	return append(c, d...)
}
