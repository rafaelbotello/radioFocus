package core

import (
	"encoding/json"
	"math/rand/v2"
	"testing"
	"time"
)

func vids(ids ...string) []Source {
	out := make([]Source, len(ids))
	for i, id := range ids {
		out[i] = Source{Type: Video, ID: id}
	}
	return out
}

func newTestRadio(t *testing.T) *Radio {
	t.Helper()
	r := rand.New(rand.NewPCG(1, 2))
	radio, err := NewRadio([]*Station{
		{ID: "lofi", Name: "lofi", Sources: vids("a", "b", "c", "d")},
		{ID: "gaming", Name: "gaming", Substations: []*Substation{
			{ID: "zelda", Name: "zelda", Sources: vids("z1", "z2")},
			{ID: "pokemon", Name: "pokemon", Sources: vids("p1")},
		}},
	}, r.Float64)
	if err != nil {
		t.Fatal(err)
	}
	return radio
}

func TestRotationPlaysEachOncePerCycle(t *testing.T) {
	radio := newTestRadio(t)
	last := ""
	for cycle := 0; cycle < 20; cycle++ {
		seen := map[string]bool{}
		for i := 0; i < 4; i++ {
			src, ok := radio.Next()
			if !ok {
				t.Fatal("no pick")
			}
			if seen[src.ID] {
				t.Fatalf("cycle %d: %s repeated before the cycle ended", cycle, src.ID)
			}
			if src.ID == last {
				t.Fatalf("cycle %d: %s twice in a row", cycle, src.ID)
			}
			seen[src.ID] = true
			last = src.ID
		}
	}
}

func TestBadSourcesAreSkipped(t *testing.T) {
	radio := newTestRadio(t)
	for _, id := range []string{"a", "b", "c"} {
		radio.MarkBad(Source{ID: id})
	}
	for i := 0; i < 5; i++ {
		if src, _ := radio.Next(); src.ID != "d" {
			t.Fatalf("got %s, want d", src.ID)
		}
	}
	radio.MarkBad(Source{ID: "d"})
	if _, ok := radio.Next(); ok {
		t.Fatal("want no pick when every source failed")
	}
}

func TestSubstations(t *testing.T) {
	radio := newTestRadio(t)
	radio.Turn(1)
	if got := radio.SubList(); len(got) != 3 || got[0] != "all" {
		t.Fatalf("sub list %v", got)
	}
	if radio.SubID() != "all" || radio.Key() != "gaming/all" {
		t.Fatalf("key %s", radio.Key())
	}
	if !radio.MoveSub(5) || radio.SubIndex() != 2 || radio.SubID() != "pokemon" {
		t.Fatalf("MoveSub should clamp to the last substation, got %d", radio.SubIndex())
	}
	if src, _ := radio.Next(); src.ID != "p1" {
		t.Fatalf("got %s", src.ID)
	}
	// A removed substation clamps the saved position.
	radio.Station().Substations = radio.Station().Substations[:1]
	if radio.SubIndex() != 1 {
		t.Fatalf("SubIndex %d, want clamp to 1", radio.SubIndex())
	}
	radio.Turn(1) // wraps back to lofi
	if radio.SubID() != "" || radio.Key() != "lofi/" {
		t.Fatalf("plain station key %q", radio.Key())
	}
}

func TestParseStations(t *testing.T) {
	data := []byte(`[
	  {"id":"a","sources":[{"type":"video","id":"x"},{"type":"nope","id":"y"},{"id":"z"}]},
	  {"id":"b","substations":[{"id":"s","name":"S","sources":[{"type":"live","id":"l"}]},{"id":"empty","sources":[]}]},
	  {"id":"c","sources":[]}
	]`)
	st, err := ParseStations(data)
	if err != nil {
		t.Fatal(err)
	}
	if len(st) != 2 || len(st[0].Sources) != 1 || st[0].Name != "a" {
		t.Fatalf("stations %+v", st)
	}
	if len(st[1].Substations) != 1 || st[1].Substations[0].Name != "S" {
		t.Fatalf("substations %+v", st[1].Substations)
	}
	if _, err := ParseStations([]byte(`{}`)); err == nil {
		t.Fatal("want error for a non-array")
	}
}

func TestParseYouTube(t *testing.T) {
	cases := map[string]Source{
		"dQw4w9WgXcQ": {Type: Video, ID: "dQw4w9WgXcQ"},
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ":   {Type: Video, ID: "dQw4w9WgXcQ"},
		"youtube.com/watch?v=dQw4w9WgXcQ&list=RDxyz":    {Type: Video, ID: "dQw4w9WgXcQ"},
		"m.youtube.com/watch?v=dQw4w9WgXcQ":             {Type: Video, ID: "dQw4w9WgXcQ"},
		"music.youtube.com/watch?v=dQw4w9WgXcQ":         {Type: Video, ID: "dQw4w9WgXcQ"},
		"https://youtu.be/dQw4w9WgXcQ?t=3":              {Type: Video, ID: "dQw4w9WgXcQ"},
		"https://www.youtube.com/live/dQw4w9WgXcQ":      {Type: Live, ID: "dQw4w9WgXcQ"},
		"https://youtube.com/shorts/dQw4w9WgXcQ":        {Type: Video, ID: "dQw4w9WgXcQ"},
		"https://www.youtube.com/embed/dQw4w9WgXcQ":     {Type: Video, ID: "dQw4w9WgXcQ"},
		"https://www.youtube.com/playlist?list=PLabc_1": {Type: Playlist, ID: "PLabc_1"},
	}
	for in, want := range cases {
		got, ok := ParseYouTube(in)
		if !ok || got != want {
			t.Errorf("%q: got %+v %v, want %+v", in, got, ok, want)
		}
	}
	for _, in := range []string{"", "hello", "https://vimeo.com/123", "https://youtube.com/playlist?list=RDabc", "youtu.be/short"} {
		if _, ok := ParseYouTube(in); ok {
			t.Errorf("%q: want rejected", in)
		}
	}
}

func TestCustomEditing(t *testing.T) {
	st := EmptyCustom()
	sub := TargetSub(st, "all")
	if sub.ID != "general" {
		t.Fatalf("target %s", sub.ID)
	}
	if !AddVideo(sub, Source{Type: Video, ID: "v1"}) || AddVideo(sub, Source{Type: Video, ID: "v1"}) {
		t.Fatal("AddVideo should add once")
	}
	chill := AddSub(st, "  Chill   Beats ")
	if chill.ID != "chill-beats" || chill.Name != "Chill Beats" {
		t.Fatalf("sub %+v", chill)
	}
	if AddSub(st, "chill beats") != chill {
		t.Fatal("same name should reuse the substation")
	}
	if AddSub(st, "All").ID != "all-2" {
		t.Fatal(`"all" is reserved`)
	}
	AddVideo(chill, Source{Type: Video, ID: "v1"})
	if !RemoveVideo(st, "v1") || len(sub.Sources)+len(chill.Sources) != 0 {
		t.Fatal("RemoveVideo should remove from every substation")
	}
	if !RemoveSub(st, "chill-beats") || len(st.Substations) != 2 {
		t.Fatalf("RemoveSub: %d left", len(st.Substations))
	}
}

func TestMergeCustomRoundTrip(t *testing.T) {
	st := EmptyCustom()
	file := []byte(`{"id":"custom","name":"custom","substations":[
	  {"id":"Focus Mix","name":"focus mix","sources":[{"type":"video","id":"a","title":"A"},{"type":"video","id":"b"}]}
	],"sources":[{"type":"video","id":"loose"}]}`)
	n, ok := MergeCustom(st, file)
	if !ok || n != 3 {
		t.Fatalf("merge added %d ok=%v", n, ok)
	}
	if st.Substations[0].ID != "general" || st.Substations[1].ID != "focus-mix" {
		t.Fatalf("subs %+v", st.Substations)
	}
	// Export and import again: nothing is duplicated.
	out, _ := json.Marshal(ToJSON(st))
	if n, ok := MergeCustom(st, out); !ok || n != 0 {
		t.Fatalf("re-import added %d", n)
	}
	if _, ok := MergeCustom(st, []byte(`{"hello":1}`)); ok {
		t.Fatal("non-station data should not be recognised")
	}
}

func TestPomodoro(t *testing.T) {
	now := time.Unix(0, 0)
	p := NewPomodoro(10*time.Second, 5*time.Second)
	p.Now = func() time.Time { return now }
	p.Toggle()
	if p.Phase() != Focus || FormatTime(p.Remaining()) != "00:10" {
		t.Fatalf("%s %s", p.Phase(), FormatTime(p.Remaining()))
	}
	now = now.Add(10 * time.Second)
	if ph, changed := p.Tick(); !changed || ph != Break {
		t.Fatalf("want break, got %s", ph)
	}
	now = now.Add(5 * time.Second)
	if ph, changed := p.Tick(); !changed || ph != Focus {
		t.Fatalf("want focus, got %s", ph)
	}
	p.Toggle()
	if p.Phase() != Idle || p.Remaining() != 0 {
		t.Fatal("want idle")
	}
	if FormatTime(61500*time.Millisecond) != "01:02" {
		t.Fatal(FormatTime(61500 * time.Millisecond))
	}
}
