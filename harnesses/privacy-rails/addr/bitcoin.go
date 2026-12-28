package addr

import (
	"crypto/sha256"
	"errors"
	"strings"
)

// CheckBitcoin verifies a mainnet Bitcoin address used as a refund or
// destination: bech32/bech32m segwit (bc1, BIP-173/350) or base58check P2PKH
// / P2SH (1..., 3...).
func CheckBitcoin(s string) error {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(strings.ToLower(s), "bc1") {
		hrp, data, enc, err := bech32Decode(s, 90)
		if err != nil {
			return err
		}
		if hrp != "bc" || len(data) < 1 {
			return errors.New("bitcoin: hrp is not bc")
		}
		ver := data[0]
		prog, err := convertBits(data[1:], 5, 8, false)
		if err != nil {
			return err
		}
		if ver > 16 || len(prog) < 2 || len(prog) > 40 {
			return errors.New("bitcoin: bad witness program")
		}
		if ver == 0 && (enc != encBech32 || (len(prog) != 20 && len(prog) != 32)) {
			return errors.New("bitcoin: bad v0 witness program")
		}
		if ver != 0 && enc != encBech32m {
			return errors.New("bitcoin: v1+ must be bech32m")
		}
		return nil
	}
	raw, err := base58Decode(s)
	if err != nil {
		return err
	}
	if len(raw) != 25 || (raw[0] != 0x00 && raw[0] != 0x05) {
		return errors.New("bitcoin: not a mainnet base58 address")
	}
	a := sha256.Sum256(raw[:21])
	b := sha256.Sum256(a[:])
	for i := 0; i < 4; i++ {
		if b[i] != raw[21+i] {
			return errors.New("bitcoin: base58check checksum mismatch")
		}
	}
	return nil
}
