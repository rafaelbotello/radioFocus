package core

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
)

// The user's own "custom" station, in the same JSON shape as the web app's
// backup file (radio-focus-custom.json) and a stations.json entry.

const (
	CustomID = "custom"
	// Where videos go when they're added while "all" is selected.
	general = "general"
)

func EmptyCustom() *Station {
	return &Station{ID: CustomID, Name: "custom", Editable: true}
}

// CustomJSON is the file shape: { id, name, substations }.
type CustomJSON struct {
	ID          string        `json:"id"`
	Name        string        `json:"name"`
	Substations []*Substation `json:"substations"`
}

func ToJSON(st *Station) CustomJSON {
	subs := st.Substations
	if subs == nil {
		subs = []*Substation{}
	}
	for _, s := range subs {
		if s.Sources == nil {
			s.Sources = []Source{}
		}
	}
	return CustomJSON{ID: st.ID, Name: st.Name, Substations: subs}
}

var (
	nonSlug   = regexp.MustCompile(`[^a-z0-9]+`)
	edgeDash  = regexp.MustCompile(`^-+|-+$`)
	spaceRuns = regexp.MustCompile(`\s+`)
)

func slug(name string) string {
	s := edgeDash.ReplaceAllString(nonSlug.ReplaceAllString(strings.ToLower(name), "-"), "")
	if s == "" {
		return "sub"
	}
	return s
}

// ensureSub finds a substation by id, or creates it (at the end; "general" goes first).
func ensureSub(st *Station, id, name string) *Substation {
	for _, s := range st.Substations {
		if s.ID == id {
			return s
		}
	}
	sub := &Substation{ID: id, Name: name, Sources: []Source{}}
	if id == general {
		st.Substations = append([]*Substation{sub}, st.Substations...)
	} else {
		st.Substations = append(st.Substations, sub)
	}
	return sub
}

// AddSub makes a new substation from a typed name. Reuses one with the same name.
func AddSub(st *Station, name string) *Substation {
	clean := spaceRuns.ReplaceAllString(strings.TrimSpace(name), " ")
	if r := []rune(clean); len(r) > 32 {
		clean = string(r[:32])
	}
	for _, s := range st.Substations {
		if strings.EqualFold(s.Name, clean) {
			return s
		}
	}
	base := slug(clean)
	id := base
	taken := func(id string) bool {
		if id == "all" {
			return true
		}
		for _, s := range st.Substations {
			if s.ID == id {
				return true
			}
		}
		return false
	}
	for n := 2; taken(id); n++ {
		id = base + "-" + strconv.Itoa(n)
	}
	return ensureSub(st, id, clean)
}

// TargetSub is the substation new videos go into: the given one, or "general" when on "all".
func TargetSub(st *Station, subID string) *Substation {
	for _, s := range st.Substations {
		if s.ID == subID {
			return s
		}
	}
	return ensureSub(st, general, general)
}

// AddVideo adds a video to a substation. False if it's already there.
func AddVideo(sub *Substation, src Source) bool {
	for _, s := range sub.Sources {
		if s.ID == src.ID {
			return false
		}
	}
	sub.Sources = append(sub.Sources, src)
	return true
}

// RemoveVideo removes a video from every substation it's in.
func RemoveVideo(st *Station, id string) bool {
	removed := false
	for _, sub := range st.Substations {
		kept := sub.Sources[:0]
		for _, s := range sub.Sources {
			if s.ID != id {
				kept = append(kept, s)
			}
		}
		removed = removed || len(kept) != len(sub.Sources)
		sub.Sources = kept
	}
	return removed
}

func RemoveSub(st *Station, id string) bool {
	for i, s := range st.Substations {
		if s.ID == id {
			st.Substations = append(st.Substations[:i], st.Substations[i+1:]...)
			return true
		}
	}
	return false
}

// MergeCustom merges saved or imported data into the custom station:
// substations match by id, videos by id, so importing the same file twice adds
// nothing. Accepts one station object or an array of them; loose "sources" go
// to "general". Returns how many videos were added, and false if the data
// isn't a station at all.
func MergeCustom(st *Station, data []byte) (int, bool) {
	var list []json.RawMessage
	if json.Unmarshal(data, &list) != nil {
		list = []json.RawMessage{data}
	}
	recognised := false
	added := 0
	addAll := func(sub *Substation, sources []Source) {
		for _, src := range sources {
			if AddVideo(sub, src) {
				added++
			}
		}
	}
	for _, item := range list {
		var raw struct {
			Sources     json.RawMessage `json:"sources"`
			Substations json.RawMessage `json:"substations"`
		}
		if json.Unmarshal(item, &raw) != nil {
			continue
		}
		if loose := ParseSources(raw.Sources); len(loose) > 0 {
			recognised = true
			addAll(ensureSub(st, general, general), loose)
		}
		var subs []rawSub
		if len(raw.Substations) == 0 || json.Unmarshal(raw.Substations, &subs) != nil {
			continue
		}
		for _, sub := range subs {
			sid, ok := sub.ID.(string)
			if !ok {
				continue
			}
			recognised = true
			id := slug(sid)
			name := strings.TrimSpace(str(sub.Name, ""))
			if name == "" {
				name = id
			}
			addAll(ensureSub(st, id, name), ParseSources(sub.Sources))
		}
	}
	return added, recognised
}
