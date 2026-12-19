package main

import (
	"bytes"
	"encoding/base64"
	"os"
	"strings"
	"testing"
)

// The CreateEvent layout is pinned to the official IDL
// (pump-fun/pump-public-docs, idl/pump.json): discriminator
// sha256("event:CreateEvent")[:8] = 1b 72 a9 4d de eb 63 76, then
// name, symbol, uri as u32-LE-length-prefixed strings, then the 32-byte
// mint. The fixture in testdata is built from that layout with a known
// mint so the expected base58 is independent of the decoder.
const fixtureMint = "1thX6LZfHDZZKUs92febYZhYRcXddmzfzF2NvTkPNE"

func TestBase58Encode(t *testing.T) {
	cases := []struct {
		name  string
		input []byte
		want  string
	}{
		{"system program address (32 zero bytes)", make([]byte, 32), strings.Repeat("1", 32)},
		{"58", pad32(58), "111111111111111111111111111111121"},
		{"3364", pad32(3364), "111111111111111111111111111111211"},
		{"fixture mint (leading zero byte)", func() []byte {
			b := make([]byte, 32)
			for i := range b {
				b[i] = byte(i)
			}
			return b
		}(), fixtureMint},
	}
	for _, c := range cases {
		if got := base58Encode(c.input); got != c.want {
			t.Errorf("%s: base58Encode = %q, want %q", c.name, got, c.want)
		}
	}
}

func pad32(v uint64) []byte {
	b := make([]byte, 32)
	b[31] = byte(v)
	b[30] = byte(v >> 8)
	return b
}

func TestDecodeCreateEventFixture(t *testing.T) {
	raw, err := os.ReadFile("testdata/create_event.log")
	if err != nil {
		t.Fatal(err)
	}
	var createLine string
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.HasPrefix(line, "Program data: ") && strings.Contains(line, "cHVtcGtpbg") {
			createLine = line
		}
	}
	if createLine == "" {
		t.Fatal("fixture create line not found")
	}
	mint, err := decodeCreateEvent(createLine[len("Program data: "):])
	if err != nil {
		t.Fatalf("decodeCreateEvent: %v", err)
	}
	if mint != fixtureMint {
		t.Errorf("mint = %q, want %q", mint, fixtureMint)
	}
}

// scanCreateLogs must pick the CreateEvent out of a realistic log stream
// and skip every other "Program data:" line: transactions that mention the
// pump program carry events from other programs too.
func TestScanCreateLogsSkipsOtherEvents(t *testing.T) {
	raw, err := os.ReadFile("testdata/create_event.log")
	if err != nil {
		t.Fatal(err)
	}
	mints := scanCreateLogs(strings.Split(strings.TrimSpace(string(raw)), "\n"))
	if len(mints) != 1 || mints[0] != fixtureMint {
		t.Errorf("scanCreateLogs = %v, want [%s]", mints, fixtureMint)
	}
}

func TestDecodeCreateEventRejects(t *testing.T) {
	// Wrong discriminator (a TradeEvent payload).
	if _, err := decodeCreateEvent("bddb7fd34ee661eeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"); err == nil {
		t.Error("wrong discriminator should fail")
	}
	// Truncated mint.
	if _, err := decodeCreateEvent("G3KpTd7rY3YHAAAAcHVtcGtpbgMAAABQS0MaAAAAaHR0cHM6Ly9hcndlYXZlLm5ldC9hYmMxMjMAAQIDBAUG"); err == nil {
		t.Error("truncated payload should fail")
	}
	// Not base64 at all.
	if _, err := decodeCreateEvent("!!!not base64!!!"); err == nil {
		t.Error("bad base64 should fail")
	}
}

// base58Decode must be the exact inverse of base58Encode for every byte
// pattern the structured path can deliver, including leading zero bytes.
func TestBase58RoundTrip(t *testing.T) {
	cases := [][]byte{
		{},
		{0},
		{0, 0, 1},
		{1, 2, 3},
		make([]byte, 32),
	}
	seed := uint64(42)
	next := func() byte {
		seed = seed*6364136223846793005 + 1442695040888963407
		return byte(seed >> 33)
	}
	for n := 1; n <= 64; n++ {
		b := make([]byte, n)
		for i := range b {
			b[i] = next()
		}
		cases = append(cases, b)
	}
	for _, c := range cases {
		dec, ok := base58Decode(base58Encode(c))
		if !ok || !bytes.Equal(dec, c) {
			t.Errorf("round trip failed for %x: got %x (ok=%v)", c, dec, ok)
		}
	}
}

func TestBase58DecodeInvalid(t *testing.T) {
	// 0, O, I and lowercase l are not in the alphabet.
	for _, s := range []string{"0", "O", "I", "l", "abc0", "1O"} {
		if _, ok := base58Decode(s); ok {
			t.Errorf("base58Decode(%q) = ok, want failure", s)
		}
	}
}

// The structured path decodes emit-tagged payloads only: the tag, then the
// CreateEvent discriminator. A bare log-path payload, a Buy discriminator
// or a truncated body must all be rejected.
func TestDecodeCpiCreateEvent(t *testing.T) {
	raw, err := base64.StdEncoding.DecodeString(fixtureCreateB64)
	if err != nil {
		t.Fatal(err)
	}
	tagged := append(append([]byte{}, emitCpiTag...), raw...)
	if mint, ok := decodeCpiCreateEvent(tagged); !ok || mint != fixtureMint {
		t.Errorf("decodeCpiCreateEvent = (%q, %v), want (%s, true)", mint, ok, fixtureMint)
	}
	// Bare payload without the tag (the log path's shape).
	if _, ok := decodeCpiCreateEvent(raw); ok {
		t.Error("untagged payload should be rejected")
	}
	// Tagged but a Buy (TradeEvent) discriminator.
	buy, err := base64.StdEncoding.DecodeString("bddb7fd34ee661eeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := decodeCpiCreateEvent(append(append([]byte{}, emitCpiTag...), buy...)); ok {
		t.Error("tagged Buy discriminator should be rejected")
	}
	// Tagged but truncated.
	if _, ok := decodeCpiCreateEvent(append(append([]byte{}, emitCpiTag...), raw[:20]...)); ok {
		t.Error("truncated payload should be rejected")
	}
	if _, ok := decodeCpiCreateEvent(nil); ok {
		t.Error("empty payload should be rejected")
	}
}

// The invoke-stack walk is strict: "Program data:" counts only while the
// pump program is on top of the stack, log/consume/failed-to-complete lines
// never touch the stack, and success/failed pop only their own program.
func TestScanCreateLogsStackEdges(t *testing.T) {
	const dataLine = "Program data: " + fixtureCreateB64
	const pumpInvoke = "Program " + pumpProgram + " invoke [1]"
	const pumpInvoke2 = "Program " + pumpProgram + " invoke [2]"
	const pumpSuccess = "Program " + pumpProgram + " success"
	const otherInvoke = "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]"
	const otherSuccess = "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success"

	cases := []struct {
		name string
		logs []string
		want int
	}{
		{"data before any invoke", []string{dataLine}, 0},
		{"log line mentioning data", []string{pumpInvoke, "Program log: Program data: " + fixtureCreateB64, pumpSuccess}, 0},
		{"mismatched success does not pop", []string{pumpInvoke, otherInvoke, pumpSuccess, dataLine, otherSuccess, dataLine}, 1},
		{"consume lines do not touch the stack", []string{pumpInvoke, "Program consume: whatever", dataLine, pumpSuccess}, 1},
		{"failed to complete does not touch the stack", []string{pumpInvoke, "Program failed to complete: whatever", dataLine, pumpSuccess}, 1},
		{"failed pops the program", []string{pumpInvoke, dataLine, "Program " + pumpProgram + " failed: custom program error: 0x1", dataLine}, 1},
		{"nested pump emits twice", []string{pumpInvoke, pumpInvoke2, dataLine, pumpSuccess, dataLine, pumpSuccess}, 2},
		{"consumed lines are ignored", []string{pumpInvoke, "Program " + pumpProgram + " consumed 100 of 200000 compute units", dataLine, pumpSuccess}, 1},
	}
	for _, c := range cases {
		got := scanCreateLogs(c.logs)
		if len(got) != c.want || (c.want == 1 && got[0] != fixtureMint) {
			t.Errorf("%s: scanCreateLogs = %v, want %d mints", c.name, got, c.want)
		}
	}
}
