package main

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
)

// pumpProgram is the pump.fun bonding curve program id. Every ground truth
// observation is a transaction that mentions it.
const pumpProgram = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"

// createEventDiscriminator is the first 8 bytes of sha256("event:CreateEvent"),
// the Anchor event discriminator. Verified against the official IDL
// (pump-fun/pump-public-docs, idl/pump.json) and by computing the hash:
// sha256("event:CreateEvent")[:8] == 1b 72 a9 4d de eb 63 76.
var createEventDiscriminator = []byte{27, 114, 169, 77, 222, 235, 99, 118}

// emitCpiTag prefixes the data of the inner instruction that carries a pump
// event out through a CPI: the 8-byte tag, then the Anchor event
// discriminator, then the same borsh payload the log path decodes. Even a
// top-level create emits through this inner instruction, so the structured
// path only ever sees tagged payloads, never a bare instruction.
var emitCpiTag = []byte{0xe4, 0x45, 0xa5, 0x2e, 0x51, 0xcb, 0x9a, 0x1d}

// decodeCreateEvent decodes one base64 "Program data:" payload from a pump.fun
// transaction log and returns the created mint as base58. It reads name,
// symbol, uri and mint and stops there: the rest of the event (reserves,
// flags, fee fields) is irrelevant to the race. Any payload whose
// discriminator does not match returns an error; that is the normal path for
// other programs' events inside a transaction that mentions the pump program.
func decodeCreateEvent(b64 string) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return "", fmt.Errorf("base64: %w", err)
	}
	return decodeCreateEventRaw(raw)
}

func decodeCreateEventRaw(raw []byte) (string, error) {
	if len(raw) < 8 || !bytes.Equal(raw[:8], createEventDiscriminator) {
		return "", errors.New("not a CreateEvent")
	}
	off := 8
	var strs [3]string
	for i := range strs {
		if off+4 > len(raw) {
			return "", errors.New("truncated string length")
		}
		n := int(binary.LittleEndian.Uint32(raw[off : off+4]))
		off += 4
		if n < 0 || off+n > len(raw) {
			return "", errors.New("truncated string")
		}
		strs[i] = string(raw[off : off+n])
		off += n
	}
	if off+32 > len(raw) {
		return "", errors.New("truncated mint")
	}
	return base58Encode(raw[off : off+32]), nil
}

// decodeCpiCreateEvent decodes one structured instruction data payload as
// delivered by the Yellowstone gRPC stream or the getBlock structured path:
// an emit_cpi tag, a CreateEvent discriminator, then the borsh payload. Any
// other instruction data (a pump Create or Buy call, another program's
// event) returns false. Verified against real fixtures: the tag is not part
// of the log-path payload, so the two decoders are deliberately separate.
func decodeCpiCreateEvent(raw []byte) (string, bool) {
	if len(raw) < 8 || !bytes.Equal(raw[:8], emitCpiTag) {
		return "", false
	}
	mint, err := decodeCreateEventRaw(raw[8:])
	if err != nil {
		return "", false
	}
	return mint, true
}

// scanCreateLogs returns the mint of every CreateEvent the pump program
// emitted in a transaction's log lines, in emission order. The check is a
// strict invoke-stack walk: a "Program data:" line counts only while the
// program on top of the invoke stack is the pump program, so an event from
// another program inside a transaction that mentions pump cannot slip
// through. "Program X invoke [N]" pushes X, "Program X success"/"failed"
// pops it. "Program log:", "Program consume:" and "Program failed to
// complete:" lines never touch the stack: a log message can say anything,
// and only the pump program's own data lines are events.
func scanCreateLogs(logs []string) []string {
	const (
		progPrefix = "Program "
		dataPrefix = "data: "
	)
	var mints []string
	var stack []string
	for _, line := range logs {
		if !strings.HasPrefix(line, progPrefix) {
			continue
		}
		rest := line[len(progPrefix):]
		if strings.HasPrefix(rest, dataPrefix) {
			if len(stack) > 0 && stack[len(stack)-1] == pumpProgram {
				if mint, err := decodeCreateEvent(rest[len(dataPrefix):]); err == nil {
					mints = append(mints, mint)
				}
			}
			continue
		}
		if strings.HasPrefix(rest, "log: ") || strings.HasPrefix(rest, "consume: ") || strings.HasPrefix(rest, "failed to complete:") {
			continue
		}
		pid, verb, found := strings.Cut(rest, " ")
		if !found || pid == "" {
			continue
		}
		switch {
		case strings.HasPrefix(verb, "invoke"):
			stack = append(stack, pid)
		case strings.HasPrefix(verb, "success"), strings.HasPrefix(verb, "failed"):
			if len(stack) > 0 && stack[len(stack)-1] == pid {
				stack = stack[:len(stack)-1]
			}
		}
	}
	return mints
}

const b58alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

// base58Decode is the inverse of base58Encode. The structured path (getBlock
// and the geyser stream's JSON twins) delivers instruction data as base58,
// so the block scanner needs the decode half. Returns false for a character
// outside the alphabet.
func base58Decode(s string) ([]byte, bool) {
	if s == "" {
		return nil, true
	}
	// Leading '1' characters are leading zero bytes.
	zeros := 0
	for zeros < len(s) && s[zeros] == b58alphabet[0] {
		zeros++
	}
	// Little-endian accumulation: every input digit multiplies the running
	// number by 58 and adds the digit's value.
	var le []byte
	for i := zeros; i < len(s); i++ {
		idx := strings.IndexByte(b58alphabet, s[i])
		if idx < 0 {
			return nil, false
		}
		carry := idx
		for j := range le {
			carry += int(le[j]) * 58
			le[j] = byte(carry)
			carry >>= 8
		}
		for carry > 0 {
			le = append(le, byte(carry))
			carry >>= 8
		}
	}
	out := make([]byte, zeros+len(le))
	for i, b := range le {
		out[zeros+len(le)-1-i] = b
	}
	return out, true
}

// base58Encode encodes bytes in bitcoin-style base58 (the alphabet Solana
// addresses use). Written out because the harness has no base58 dependency
// and adding one for a 32-byte address would be silly.
func base58Encode(input []byte) string {
	zeros := 0
	for zeros < len(input) && input[zeros] == 0 {
		zeros++
	}
	// Big-endian long division by 58: the buffer holds the number, each
	// outer pass peels off one base58 digit (least significant first).
	buf := make([]byte, len(input))
	copy(buf, input)
	var rev []byte
	i := zeros
	for i < len(buf) {
		rem := 0
		for j := i; j < len(buf); j++ {
			cur := int(buf[j]) + rem*256
			buf[j] = byte(cur / 58)
			rem = cur % 58
		}
		rev = append(rev, b58alphabet[rem])
		for i < len(buf) && buf[i] == 0 {
			i++
		}
	}
	out := make([]byte, 0, len(rev)+zeros)
	for k := 0; k < zeros; k++ {
		out = append(out, b58alphabet[0])
	}
	for k := len(rev) - 1; k >= 0; k-- {
		out = append(out, rev[k])
	}
	return string(out)
}
