package main

import "testing"

func TestLoadConfigKeys(t *testing.T) {
	t.Setenv("PUMPDATA_KEY_CONFIRMED", "kc")
	t.Setenv("PUMPDATA_KEY_PROCESSED", "kp")
	t.Setenv("PUMPDATA_KEY_SHRED", "ks")
	cfg := loadConfig()
	if cfg.pumpdataKeyConfirmed != "kc" || cfg.pumpdataKeyProcessed != "kp" || cfg.pumpdataKeyShred != "ks" {
		t.Errorf("keys not wired to their fields: %+v", cfg)
	}
}
