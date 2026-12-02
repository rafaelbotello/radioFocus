// Package core holds the station queue, pomodoro and link parsing, ported from
// the web app's src/core. No terminal or player code lives here.
package core

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
)

type SourceType string

const (
	Live     SourceType = "live"
	Video    SourceType = "video"
	Playlist SourceType = "playlist"
)

type Source struct {
	Type SourceType `json:"type"`
	// YouTube video ID, or playlist ID when Type is Playlist.
	ID string `json:"id"`
	// Optional label (filled in for videos added to the custom station).
	Title string `json:"title,omitempty"`
}

// URL is the YouTube page mpv (through yt-dlp) plays for this source.
func (s Source) URL() string {
	if s.Type == Playlist {
		return "https://www.youtube.com/playlist?list=" + s.ID
	}
	return "https://www.youtube.com/watch?v=" + s.ID
}

type Substation struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Sources []Source `json:"sources"`
}

type Station struct {
	ID   string
	Name string
	// Sources of a plain station. Empty for a station that has substations.
	Sources []Source
	// Optional sub-stations (e.g. gaming → zelda). Empty for a plain station.
	Substations []*Substation
	// The user's own station: always has a list, even when empty.
	Editable bool
}

// rawSource accepts anything and is validated afterwards, like parseSources.
type rawSource struct {
	Type  any `json:"type"`
	ID    any `json:"id"`
	Title any `json:"title"`
}

type rawSub struct {
	ID      any             `json:"id"`
	Name    any             `json:"name"`
	Sources json.RawMessage `json:"sources"`
}

type rawStation struct {
	ID          any             `json:"id"`
	Name        any             `json:"name"`
	Sources     json.RawMessage `json:"sources"`
	Substations json.RawMessage `json:"substations"`
}

// ParseSources keeps the entries with a string id and a known type.
func ParseSources(data json.RawMessage) []Source {
	var list []rawSource
	if len(data) == 0 || json.Unmarshal(data, &list) != nil {
		return nil
	}
	out := []Source{}
	for _, r := range list {
		id, ok := r.ID.(string)
		t, _ := r.Type.(string)
		if !ok || (t != string(Live) && t != string(Video) && t != string(Playlist)) {
			continue
		}
		src := Source{Type: SourceType(t), ID: id}
		if title, ok := r.Title.(string); ok {
			src.Title = title
		}
		out = append(out, src)
	}
	return out
}

func str(v any, fallback string) string {
	if s, ok := v.(string); ok {
		return s
	}
	return fallback
}

// ParseStations reads a stations.json document. Substations and stations
// without any sources are left out.
func ParseStations(data []byte) ([]*Station, error) {
	var list []json.RawMessage
	if err := json.Unmarshal(data, &list); err != nil {
		return nil, errors.New("stations.json must be an array")
	}
	out := []*Station{}
	for i, item := range list {
		var s rawStation
		if json.Unmarshal(item, &s) != nil {
			return nil, fmt.Errorf("station #%d is not an object", i+1)
		}
		id, ok := s.ID.(string)
		if !ok {
			return nil, fmt.Errorf(`station #%d is missing "id"`, i+1)
		}
		st := &Station{ID: id, Name: str(s.Name, id)}
		var subs []rawSub
		if len(s.Substations) > 0 && json.Unmarshal(s.Substations, &subs) == nil {
			for _, sub := range subs {
				sid, ok := sub.ID.(string)
				if !ok {
					continue
				}
				sources := ParseSources(sub.Sources)
				// Substations without videos yet are hidden until you add some.
				if len(sources) == 0 {
					continue
				}
				st.Substations = append(st.Substations, &Substation{ID: sid, Name: str(sub.Name, sid), Sources: sources})
			}
		}
		if len(st.Substations) == 0 {
			st.Sources = ParseSources(s.Sources)
		}
		if len(st.Sources) > 0 || len(st.Substations) > 0 {
			out = append(out, st)
		}
	}
	return out, nil
}

// Rotation is the per station/substation shuffle state: what has played this
// cycle, and the last pick.
type Rotation struct {
	Counts map[string]int `json:"counts"`
	Last   string         `json:"last,omitempty"`
}

type RotationState map[string]*Rotation

// Radio picks what plays next with a shuffle "bag": every source in a station
// plays once, in random order, before anything repeats. Sources that failed to
// load are skipped for the rest of the session.
//
// Stations with substations have a list position per station:
// 0 = "all" (shuffle across every substation), 1..n = a single substation.
type Radio struct {
	Stations []*Station
	index    int
	subPos   map[string]int
	rotation RotationState
	bad      map[string]bool
	random   func() float64
}

// NewRadio fails when there are no stations. random may be nil.
func NewRadio(stations []*Station, random func() float64) (*Radio, error) {
	if len(stations) == 0 {
		return nil, errors.New("no stations configured")
	}
	if random == nil {
		random = rand.Float64
	}
	return &Radio{
		Stations: stations,
		subPos:   map[string]int{},
		rotation: RotationState{},
		bad:      map[string]bool{},
		random:   random,
	}, nil
}

func (r *Radio) Station() *Station { return r.Stations[r.index] }
func (r *Radio) StationIndex() int { return r.index }

// SetStation selects a station by index. Out of range is ignored.
func (r *Radio) SetStation(i int) {
	if i >= 0 && i < len(r.Stations) {
		r.index = i
	}
}

// SetStationID selects a station by id. Unknown ids are ignored.
func (r *Radio) SetStationID(id string) {
	for i, s := range r.Stations {
		if s.ID == id {
			r.index = i
			return
		}
	}
}

// Turn moves the dial by delta (wraps around).
func (r *Radio) Turn(delta int) {
	n := len(r.Stations)
	r.index = ((r.index+delta)%n + n) % n
}

// SubList is the current station's substation list ("all" first), or nil for a plain station.
func (r *Radio) SubList() []string {
	st := r.Station()
	if len(st.Substations) == 0 && !st.Editable {
		return nil
	}
	out := []string{"all"}
	for _, s := range st.Substations {
		out = append(out, s.Name)
	}
	return out
}

// SubIndex is the position in the current station's substation list (0 = all).
func (r *Radio) SubIndex() int {
	// Clamped, in case a substation was removed from under the saved position.
	return min(r.subPos[r.Station().ID], len(r.Station().Substations))
}

// Substation is the playing substation, or nil for "all" / a plain station.
func (r *Radio) Substation() *Substation {
	if i := r.SubIndex(); i > 0 {
		return r.Station().Substations[i-1]
	}
	return nil
}

// SetSub selects a substation by list position (0 = all). Returns true if it changed.
func (r *Radio) SetSub(pos int) bool {
	subs := r.Station().Substations
	if len(subs) == 0 || pos < 0 || pos > len(subs) || pos == r.SubIndex() {
		return false
	}
	r.subPos[r.Station().ID] = pos
	return true
}

// SetSubID selects a substation by id ("all" for the shuffle). Returns true if it changed.
func (r *Radio) SetSubID(id string) bool {
	if id == "all" {
		return r.SetSub(0)
	}
	for i, s := range r.Station().Substations {
		if s.ID == id {
			return r.SetSub(i + 1)
		}
	}
	return false
}

// MoveSub moves through the substation list (no wrap-around). Returns true if it changed.
func (r *Radio) MoveSub(delta int) bool {
	n := len(r.Station().Substations)
	if n == 0 {
		return false
	}
	return r.SetSub(max(0, min(n, r.SubIndex()+delta)))
}

// SubID is the id of the selected substation ("all" when shuffling), or "" for a plain station.
func (r *Radio) SubID() string {
	st := r.Station()
	if len(st.Substations) == 0 && !st.Editable {
		return ""
	}
	if sub := r.Substation(); sub != nil {
		return sub.ID
	}
	return "all"
}

func (r *Radio) MarkBad(src Source) { r.bad[src.ID] = true }

func (r *Radio) currentSources() []Source {
	st := r.Station()
	if len(st.Substations) == 0 {
		return st.Sources
	}
	if sub := r.Substation(); sub != nil {
		return sub.Sources
	}
	var all []Source
	for _, s := range st.Substations {
		all = append(all, s.Sources...)
	}
	return all
}

// Has reports whether this source still belongs to the current station/substation and hasn't failed.
func (r *Radio) Has(src Source) bool {
	if r.bad[src.ID] {
		return false
	}
	for _, s := range r.currentSources() {
		if s.ID == src.ID {
			return true
		}
	}
	return false
}

// Key identifies the current station/substation, e.g. "gaming/zelda" or "lofi/".
func (r *Radio) Key() string { return r.Station().ID + "/" + r.SubID() }

// Next is the next source for the current station/substation, or false if every source failed.
func (r *Radio) Next() (Source, bool) {
	var usable []Source
	for _, s := range r.currentSources() {
		if !r.bad[s.ID] {
			usable = append(usable, s)
		}
	}
	if len(usable) == 0 {
		return Source{}, false
	}
	rot := r.rotation[r.Key()]
	if rot == nil {
		rot = &Rotation{}
		r.rotation[r.Key()] = rot
	}
	if rot.Counts == nil {
		rot.Counts = map[string]int{}
	}

	// Eligible: not played yet this cycle.
	var pool []Source
	for _, s := range usable {
		if rot.Counts[s.ID] == 0 {
			pool = append(pool, s)
		}
	}
	if len(pool) == 0 {
		// Everything has had its turn: start a new cycle.
		rot.Counts = map[string]int{}
		pool = usable
	}
	// Never the same thing twice in a row when there's a choice.
	if len(pool) > 1 {
		var rest []Source
		for _, s := range pool {
			if s.ID != rot.Last {
				rest = append(rest, s)
			}
		}
		// (The same video can sit in two substations, so "all" may hold duplicates.)
		if len(rest) > 0 {
			pool = rest
		}
	}
	pick := pool[min(len(pool)-1, int(r.random()*float64(len(pool))))]
	rot.Counts[pick.ID]++
	rot.Last = pick.ID
	return pick, true
}

func (r *Radio) ExportRotation() RotationState { return r.rotation }

func (r *Radio) ImportRotation(state RotationState) {
	if state != nil {
		r.rotation = state
	}
}
