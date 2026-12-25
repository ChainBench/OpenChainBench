package addr

import (
	"crypto/sha256"
	"math/big"
)

// Encoders exist only for tests: the harness never builds an address, it
// only verifies the ones it is configured with.

func encodeUnified(hrp string, recv []Receiver) string {
	var raw []byte
	for _, r := range recv {
		raw = append(raw, byte(r.Typecode), byte(len(r.Data)))
		raw = append(raw, r.Data...)
	}
	pad := make([]byte, 16)
	copy(pad, hrp)
	raw = append(raw, pad...)
	data, _ := convertBits(f4jumble(raw), 8, 5, true)
	return bech32Encode(hrp, data, encBech32m)
}

func encodeTransparent(v0, v1 byte, h []byte) string {
	body := append([]byte{v0, v1}, h...)
	a := sha256.Sum256(body)
	b := sha256.Sum256(a[:])
	full := append(body, b[:4]...)
	n := new(big.Int).SetBytes(full)
	var out []byte
	m := new(big.Int)
	for n.Sign() > 0 {
		n.DivMod(n, big.NewInt(58), m)
		out = append([]byte{b58[m.Int64()]}, out...)
	}
	for _, c := range full {
		if c != 0 {
			break
		}
		out = append([]byte{'1'}, out...)
	}
	return string(out)
}
