package stationsdata

import (
	"bytes"
	"os"
	"testing"
)

// The embedded copy must match the web app's list; run `go generate ./...` if not.
func TestEmbeddedCopyIsCurrent(t *testing.T) {
	src, err := os.ReadFile("../../../public/stations.json")
	if err != nil {
		t.Skip("public/stations.json not found:", err)
	}
	if !bytes.Equal(src, JSON) {
		t.Fatal("cli/internal/stationsdata/stations.json is out of date: run `go generate ./...` in cli/")
	}
}
