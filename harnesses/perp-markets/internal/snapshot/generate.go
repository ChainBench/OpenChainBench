package snapshot

//go:generate go run github.com/atombender/go-jsonschema@v0.24.1 --package snapshot --tags json --only-models --struct-name-from-title --output snapshot_gen.go ../../schema/snapshot.schema.json
