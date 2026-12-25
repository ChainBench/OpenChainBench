package addr

import (
	"errors"
	"fmt"
	"strings"

	"golang.org/x/crypto/sha3"
)

// MoneroKind is the address type a network byte encodes.
type MoneroKind string

const (
	MoneroStandard   MoneroKind = "standard"   // network byte 18, starts with 4
	MoneroSubaddress MoneroKind = "subaddress" // network byte 42, starts with 8
	MoneroIntegrated MoneroKind = "integrated" // network byte 19, carries a payment id
)

// ParseMonero verifies a mainnet Monero address: Monero's block base58
// (8-byte blocks to 11 characters), then the last four bytes against the
// legacy Keccak-256 of the rest, then the network byte.
func ParseMonero(s string) (MoneroKind, error) {
	s = strings.TrimSpace(s)
	raw, err := moneroBase58Decode(s)
	if err != nil {
		return "", err
	}
	if len(raw) < 5 {
		return "", errors.New("monero address: too short")
	}
	body, chk := raw[:len(raw)-4], raw[len(raw)-4:]
	h := sha3.NewLegacyKeccak256()
	h.Write(body)
	sum := h.Sum(nil)
	for i := 0; i < 4; i++ {
		if sum[i] != chk[i] {
			return "", errors.New("monero address: keccak checksum mismatch")
		}
	}
	var kind MoneroKind
	want := 0
	switch body[0] {
	case 18:
		kind, want = MoneroStandard, 1+64
	case 42:
		kind, want = MoneroSubaddress, 1+64
	case 19:
		kind, want = MoneroIntegrated, 1+64+8
	default:
		return "", fmt.Errorf("monero address: network byte %d is not mainnet", body[0])
	}
	if len(body) != want {
		return "", fmt.Errorf("monero address: %d bytes, want %d", len(body), want)
	}
	return kind, nil
}

// Encoded length of a block of n bytes, n = 0..8.
var moneroBlockChars = [9]int{0, 2, 3, 5, 6, 7, 9, 10, 11}

func moneroBase58Decode(s string) ([]byte, error) {
	full, rest := len(s)/11, len(s)%11
	restBytes := -1
	for n, c := range moneroBlockChars {
		if c == rest {
			restBytes = n
		}
	}
	if restBytes < 0 {
		return nil, errors.New("monero base58: invalid length")
	}
	out := make([]byte, 0, full*8+restBytes)
	for i := 0; i <= full; i++ {
		var chunk string
		size := 8
		if i < full {
			chunk = s[i*11 : i*11+11]
		} else {
			if rest == 0 {
				break
			}
			chunk, size = s[full*11:], restBytes
		}
		var v uint64
		for _, ch := range chunk {
			idx := strings.IndexRune(b58, ch)
			if idx < 0 {
				return nil, errors.New("monero base58: invalid character")
			}
			hi := v * 58
			if v != 0 && hi/58 != v {
				return nil, errors.New("monero base58: block overflow")
			}
			v = hi + uint64(idx)
			if v < hi {
				return nil, errors.New("monero base58: block overflow")
			}
		}
		if size < 8 && v>>(uint(size)*8) != 0 {
			return nil, errors.New("monero base58: block overflow")
		}
		for b := size - 1; b >= 0; b-- {
			out = append(out, byte(v>>(uint(b)*8)))
		}
	}
	return out, nil
}
