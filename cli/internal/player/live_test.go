package player

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"radiofocus/internal/core"
)

// Live tests talk to the real mpv, yt-dlp and YouTube. They only run with
// RADIOFOCUS_LIVE=1:  RADIOFOCUS_LIVE=1 go test ./internal/player -v
func live(t *testing.T) {
	t.Helper()
	if os.Getenv("RADIOFOCUS_LIVE") != "1" {
		t.Skip("set RADIOFOCUS_LIVE=1 to run against mpv and YouTube")
	}
	if missing := Check(); len(missing) > 0 {
		t.Fatalf("missing %v", missing)
	}
}

// collect reads events until stop returns true or the timeout passes.
func collect(t *testing.T, m *MPV, timeout time.Duration, stop func(Event) bool) []Event {
	t.Helper()
	var got []Event
	deadline := time.After(timeout)
	for {
		select {
		case ev, ok := <-m.Events():
			if !ok {
				t.Fatal("mpv exited")
			}
			got = append(got, ev)
			t.Logf("event %s %s %s %s", ev.Kind, ev.Name, ev.Reason, string(ev.Data))
			if stop(ev) {
				return got
			}
		case <-deadline:
			t.Fatalf("timed out after %d events", len(got))
		}
	}
}

func TestLivePlayAndFail(t *testing.T) {
	live(t)
	m, err := Start(30)
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()

	// A video from the built-in list: should open and start playing.
	if err := m.Load(core.Source{Type: core.Video, ID: "3sL0omwElxw"}.URL(), false); err != nil {
		t.Fatal(err)
	}
	loaded := false
	collect(t, m, 60*time.Second, func(ev Event) bool {
		if ev.Kind == "file-loaded" {
			loaded = true
		}
		return ev.Kind == "playback-restart"
	})
	if !loaded {
		t.Fatal("playback started without file-loaded")
	}

	// A video that doesn't exist: never opens, and mpv goes idle.
	if err := m.Load(core.Source{Type: core.Video, ID: "aaaaaaaaaaa"}.URL(), false); err != nil {
		t.Fatal(err)
	}
	started, loaded := false, false
	collect(t, m, 60*time.Second, func(ev Event) bool {
		switch {
		case ev.Kind == "start-file":
			started = true
		case ev.Kind == "file-loaded":
			loaded = true
		case started && ev.Kind == "property" && ev.Name == PropIdle:
			var idle bool
			_ = json.Unmarshal(ev.Data, &idle)
			return idle
		}
		return false
	})
	if loaded {
		t.Fatal("a missing video should not reach file-loaded")
	}
}

func TestLiveLookup(t *testing.T) {
	live(t)
	title, err := Lookup(core.Source{Type: core.Video, ID: "3sL0omwElxw"})
	if err != nil || title == "" {
		t.Fatalf("title %q err %v", title, err)
	}
	t.Log("title:", title)
	if _, err := Lookup(core.Source{Type: core.Video, ID: "aaaaaaaaaaa"}); err == nil {
		t.Fatal("want an error for a missing video")
	} else {
		t.Log("missing video:", err)
	}
}

func TestChimeWAV(t *testing.T) {
	wav := chimeWAV([2]float64{659.25, 987.77})
	if string(wav[:4]) != "RIFF" || string(wav[8:12]) != "WAVE" || len(wav) < 44+sampleRate {
		t.Fatalf("bad wav header or length %d", len(wav))
	}
}
