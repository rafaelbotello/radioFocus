// Package store saves settings and the custom station in the OS config folder
// (%AppData%\radiofocus on Windows, ~/.config/radiofocus on Linux,
// ~/Library/Application Support/radiofocus on macOS).
package store

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"radiofocus/internal/core"
)

// State is what's remembered between runs (state.json).
type State struct {
	Station string `json:"station,omitempty"`
	// Last substation picked on each station, by station id.
	Subs     map[string]string  `json:"subs,omitempty"`
	Volume   *int               `json:"volume,omitempty"`
	Rotation core.RotationState `json:"rotation,omitempty"`
}

type Store struct {
	Dir string
}

// Open makes sure the config folder exists.
func Open() (*Store, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(base, "radiofocus")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &Store{Dir: dir}, nil
}

func (s *Store) path(name string) string { return filepath.Join(s.Dir, name) }

// StationsOverride returns the user's own stations.json, if there is one.
func (s *Store) StationsOverride() ([]byte, bool) {
	data, err := os.ReadFile(s.path("stations.json"))
	return data, err == nil
}

// LoadState never fails: a missing or unreadable file gives an empty state.
func (s *Store) LoadState() State {
	st := State{}
	if data, err := os.ReadFile(s.path("state.json")); err == nil {
		_ = json.Unmarshal(data, &st)
	}
	if st.Subs == nil {
		st.Subs = map[string]string{}
	}
	return st
}

func (s *Store) SaveState(st State) error {
	return writeJSON(s.path("state.json"), st)
}

// LoadCustom reads custom.json into a fresh custom station (empty if missing).
func (s *Store) LoadCustom() *core.Station {
	st := core.EmptyCustom()
	if data, err := os.ReadFile(s.path("custom.json")); err == nil {
		core.MergeCustom(st, data)
	}
	return st
}

func (s *Store) SaveCustom(st *core.Station) error {
	return writeJSON(s.path("custom.json"), core.ToJSON(st))
}

// ExportCustom writes the web-compatible backup file and returns its full path.
func ExportCustom(st *core.Station, path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	return abs, writeJSON(abs, core.ToJSON(st))
}

// writeJSON writes to a temp file and renames it, so a crash never leaves half a file.
func writeJSON(path string, v any) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	_, werr := tmp.Write(append(data, '\n'))
	cerr := tmp.Close()
	if err := errors.Join(werr, cerr); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	return nil
}
