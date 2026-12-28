package addr

import (
	"errors"
	"math/big"
	"strings"
)

// --- bech32 / bech32m (BIP-173, BIP-350) ---

const bech32Charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"

type encoding int

const (
	encBech32 encoding = iota + 1
	encBech32m
)

func polymod(values []byte) uint32 {
	gen := [5]uint32{0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3}
	chk := uint32(1)
	for _, v := range values {
		b := chk >> 25
		chk = (chk&0x1ffffff)<<5 ^ uint32(v)
		for i := 0; i < 5; i++ {
			if (b>>uint(i))&1 == 1 {
				chk ^= gen[i]
			}
		}
	}
	return chk
}

func hrpExpand(hrp string) []byte {
	out := make([]byte, 0, len(hrp)*2+1)
	for i := 0; i < len(hrp); i++ {
		out = append(out, hrp[i]>>5)
	}
	out = append(out, 0)
	for i := 0; i < len(hrp); i++ {
		out = append(out, hrp[i]&31)
	}
	return out
}

// bech32Decode returns the hrp and the 5-bit data without the checksum.
// maxLen < 0 lifts the 90-character limit, as ZIP-316 does for unified
// addresses.
func bech32Decode(s string, maxLen int) (string, []byte, encoding, error) {
	if maxLen >= 0 && len(s) > maxLen {
		return "", nil, 0, errors.New("bech32: too long")
	}
	low := strings.ToLower(s)
	if low != s && strings.ToUpper(s) != s {
		return "", nil, 0, errors.New("bech32: mixed case")
	}
	pos := strings.LastIndexByte(low, '1')
	if pos < 1 || pos+7 > len(low) {
		return "", nil, 0, errors.New("bech32: bad separator position")
	}
	hrp := low[:pos]
	data := make([]byte, 0, len(low)-pos-1)
	for _, c := range low[pos+1:] {
		idx := strings.IndexRune(bech32Charset, c)
		if idx < 0 {
			return "", nil, 0, errors.New("bech32: invalid character")
		}
		data = append(data, byte(idx))
	}
	switch polymod(append(hrpExpand(hrp), data...)) {
	case 1:
		return hrp, data[:len(data)-6], encBech32, nil
	case 0x2bc830a3:
		return hrp, data[:len(data)-6], encBech32m, nil
	}
	return "", nil, 0, errors.New("bech32: checksum mismatch")
}

func bech32Encode(hrp string, data []byte, enc encoding) string {
	c := uint32(1)
	if enc == encBech32m {
		c = 0x2bc830a3
	}
	values := append(hrpExpand(hrp), data...)
	values = append(values, 0, 0, 0, 0, 0, 0)
	mod := polymod(values) ^ c
	var sb strings.Builder
	sb.WriteString(hrp)
	sb.WriteByte('1')
	for _, d := range data {
		sb.WriteByte(bech32Charset[d])
	}
	for i := 0; i < 6; i++ {
		sb.WriteByte(bech32Charset[(mod>>uint(5*(5-i)))&31])
	}
	return sb.String()
}

func convertBits(data []byte, from, to uint, pad bool) ([]byte, error) {
	acc, bits := uint32(0), uint(0)
	maxv := uint32(1)<<to - 1
	var out []byte
	for _, v := range data {
		if uint32(v)>>from != 0 {
			return nil, errors.New("convertbits: value out of range")
		}
		acc = acc<<from | uint32(v)
		bits += from
		for bits >= to {
			bits -= to
			out = append(out, byte(acc>>bits&maxv))
		}
	}
	if pad {
		if bits > 0 {
			out = append(out, byte(acc<<(to-bits)&maxv))
		}
	} else if bits >= from || acc<<(to-bits)&maxv != 0 {
		return nil, errors.New("convertbits: non-zero padding")
	}
	return out, nil
}

// --- base58 (Bitcoin alphabet, used by Zcash transparent addresses) ---

const b58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

func base58Decode(s string) ([]byte, error) {
	n := new(big.Int)
	base := big.NewInt(58)
	for _, ch := range s {
		idx := strings.IndexRune(b58, ch)
		if idx < 0 {
			return nil, errors.New("base58: invalid character")
		}
		n.Mul(n, base)
		n.Add(n, big.NewInt(int64(idx)))
	}
	raw := n.Bytes()
	for i := 0; i < len(s) && s[i] == '1'; i++ {
		raw = append([]byte{0}, raw...)
	}
	return raw, nil
}
