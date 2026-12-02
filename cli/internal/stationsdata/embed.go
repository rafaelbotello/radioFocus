// Package stationsdata holds the station list built into the binary: a copy of
// the web app's public/stations.json, refreshed by `go generate ./...`.
package stationsdata

import _ "embed"

//go:generate go run ../copyfile ../../../public/stations.json stations.json

//go:embed stations.json
var JSON []byte
