package tui

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	tea "github.com/charmbracelet/bubbletea"

	"radiofocus/internal/core"
	"radiofocus/internal/player"
	"radiofocus/internal/stationsdata"
	"radiofocus/internal/store"
)

// Drives the real TUI model against a real mpv and YouTube, key by key.
// Only runs with RADIOFOCUS_LIVE=1:  RADIOFOCUS_LIVE=1 go test ./internal/tui -v

const wait = 90 * time.Second

type harness struct {
	t    *testing.T
	m    *Model
	msgs chan tea.Msg
}

// run executes a command in the background, as Bubble Tea would.
func (h *harness) run(cmd tea.Cmd) {
	if cmd == nil {
		return
	}
	go func() {
		if msg := cmd(); msg != nil {
			h.msgs <- msg
		}
	}()
}

func (h *harness) handle(msg tea.Msg) {
	switch msg := msg.(type) {
	case tea.BatchMsg:
		for _, c := range msg {
			h.run(c)
		}
		return
	case tea.QuitMsg:
		return
	}
	_, cmd := h.m.Update(msg)
	h.run(cmd)
}

// until processes messages until cond holds.
func (h *harness) until(what string, cond func() bool) {
	h.t.Helper()
	deadline := time.After(wait)
	for !cond() {
		select {
		case msg := <-h.msgs:
			h.handle(msg)
		case <-deadline:
			h.t.Fatalf("timed out waiting for %s (status %s, note %q, key %s)", what, h.m.status, h.m.note, h.m.playKey)
		}
	}
	h.t.Logf("ok: %s  [%s %s %q]", what, h.m.status, h.m.playKey, h.m.title)
}

// settle processes messages for a while (lets debounce timers fire).
func (h *harness) settle(d time.Duration) {
	end := time.After(d)
	for {
		select {
		case msg := <-h.msgs:
			h.handle(msg)
		case <-end:
			return
		}
	}
}

func (h *harness) key(k string) {
	var msg tea.KeyMsg
	switch k {
	case "left":
		msg = tea.KeyMsg{Type: tea.KeyLeft}
	case "right":
		msg = tea.KeyMsg{Type: tea.KeyRight}
	case "up":
		msg = tea.KeyMsg{Type: tea.KeyUp}
	case "down":
		msg = tea.KeyMsg{Type: tea.KeyDown}
	case "enter":
		msg = tea.KeyMsg{Type: tea.KeyEnter}
	case "esc":
		msg = tea.KeyMsg{Type: tea.KeyEsc}
	case " ":
		msg = tea.KeyMsg{Type: tea.KeySpace, Runes: []rune{' '}}
	default:
		msg = tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune(k)}
	}
	h.handle(msg)
}

func (h *harness) paste(text string) {
	h.handle(tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune(text), Paste: true})
}

func (h *harness) playing() bool { return h.m.status == stPlaying && h.m.playKey == h.m.radio.Key() }

func TestLiveConsole(t *testing.T) {
	if os.Getenv("RADIOFOCUS_LIVE") != "1" {
		t.Skip("set RADIOFOCUS_LIVE=1 to run against mpv and YouTube")
	}
	t.Chdir(t.TempDir()) // export writes to the current folder
	st := &store.Store{Dir: t.TempDir()}

	stations, err := core.ParseStations(stationsdata.JSON)
	if err != nil {
		t.Fatal(err)
	}
	// A station whose only video doesn't exist: should end up "no signal".
	broken := &core.Station{ID: "broken", Name: "broken", Sources: []core.Source{{Type: core.Video, ID: "aaaaaaaaaaa"}}}
	mine := st.LoadCustom()
	radio, err := core.NewRadio(append(append(stations, broken), mine), nil)
	if err != nil {
		t.Fatal(err)
	}
	mpv, err := player.Start(20)
	if err != nil {
		t.Fatal(err)
	}
	defer mpv.Close()

	pomo := core.NewPomodoro(2*time.Second, 2*time.Second)
	h := &harness{t: t, msgs: make(chan tea.Msg, 256)}
	h.m = New(radio, mine, pomo, mpv, st, st.LoadState(), 20)
	h.run(h.m.Init())
	if !h.m.listOpen {
		t.Fatal("the substation list should pop up on a station with substations")
	}
	h.settle(2500 * time.Millisecond)
	if h.m.listOpen {
		t.Fatal("the list should hide after 2s")
	}
	h.until("first station plays", h.playing)

	// ← / →: change station after the debounce.
	h.key("right")
	h.until("second station plays", func() bool { return h.playing() && h.m.radio.StationIndex() == 1 })

	// ↑ / ↓: substation.
	h.key("down")
	h.until("a substation plays", func() bool { return h.playing() && !strings.HasSuffix(h.m.playKey, "/all") })

	// space: pause and resume.
	h.key(" ")
	h.until("paused", func() bool { return h.m.status == stPaused })
	h.key(" ")
	h.until("resumed", h.playing)

	// volume.
	h.key("+")
	h.key("=")
	h.key("-")
	if h.m.volume != 25 {
		t.Fatalf("volume %d, want 25", h.m.volume)
	}

	// n: a different video.
	before := h.m.playing.ID
	h.key("n")
	h.until("next video", func() bool { return h.playing() && h.m.playing.ID != before })

	// The broken station: the missing video is skipped and marked bad.
	radio.SetStationID("broken")
	h.run(h.m.tune())
	h.until("no signal", func() bool { return h.m.note == "no signal on this station" })
	if radio.Has(broken.Sources[0]) {
		t.Fatal("the missing video should be marked bad")
	}

	// p: pomodoro flips focus → break → focus (chimes play in between).
	h.key("p")
	h.until("break", func() bool { return h.m.pomo.Phase() == core.Break })
	h.until("focus again", func() bool { return h.m.pomo.Phase() == core.Focus })
	h.key("p")

	// The custom station (last, so ← from the first station wraps to it).
	radio.SetStation(0)
	h.key("left")
	if radio.Station() != mine {
		t.Fatal("← from the first station should wrap to custom")
	}
	h.until("empty custom hint", func() bool { return h.m.note == "empty · press a to add" })

	// a → v: add a video by link.
	h.key("a")
	h.key("v")
	h.paste("https://www.youtube.com/watch?v=3sL0omwElxw")
	h.key("enter")
	h.until("video added and playing", func() bool { return strings.HasPrefix(h.m.note, "added: ") && h.playing() })
	saved, _ := os.ReadFile(filepath.Join(st.Dir, "custom.json"))
	if !strings.Contains(string(saved), "3sL0omwElxw") || !strings.Contains(string(saved), `"title"`) {
		t.Fatalf("custom.json missing the video and title:\n%s", saved)
	}

	// Adding it again is turned away.
	h.key("a")
	h.key("v")
	h.paste("youtu.be/3sL0omwElxw")
	h.key("enter")
	h.until("duplicate refused", func() bool { return h.m.note == "already in general" })

	// A bad link never reaches yt-dlp.
	h.key("a")
	h.key("v")
	h.paste("not a link")
	h.key("enter")
	if h.m.note != "not a youtube link" {
		t.Fatalf("note %q", h.m.note)
	}

	// Backup: ↓ past the last substation into the actions, Enter on "backup", e exports.
	for i := 0; i < 5; i++ {
		h.key("down")
	}
	if h.m.action != 1 {
		t.Fatalf("action %d, want 1 (backup)", h.m.action)
	}
	h.key("enter")
	h.key("e")
	if !strings.HasPrefix(h.m.note, "exported to ") {
		t.Fatalf("export note %q", h.m.note)
	}
	export, _ := filepath.Abs("radio-focus-custom.json")

	// Importing the same file adds nothing.
	h.key("a") // a opens the add menu; esc backs out
	h.key("esc")
	h.m.action = 1
	h.key("enter")
	h.key("i")
	h.paste(`"` + export + `"`)
	h.key("enter")
	if h.m.note != "imported 0 videos" {
		t.Fatalf("import note %q", h.m.note)
	}

	// x x removes the playing video; the station is empty again.
	h.key("x")
	if !strings.Contains(h.m.note, "x again") {
		t.Fatalf("first x note %q", h.m.note)
	}
	h.key("x")
	h.until("removed and empty", func() bool { return h.m.note == "empty · press a to add" })
	saved, _ = os.ReadFile(filepath.Join(st.Dir, "custom.json"))
	if strings.Contains(string(saved), "3sL0omwElxw") {
		t.Fatal("removed video still in custom.json")
	}

	// a → s: a new substation, then it asks for a link.
	h.key("a")
	h.key("s")
	h.paste("Chill Beats")
	h.key("enter")
	if h.m.prompt != promptAddVideo || h.m.radio.SubID() != "chill-beats" {
		t.Fatalf("prompt %d sub %s", h.m.prompt, h.m.radio.SubID())
	}
	h.key("esc")

	// Remembered for next time.
	state := st.LoadState()
	if state.Station != "custom" || state.Subs["custom"] != "chill-beats" || state.Volume == nil || *state.Volume != 25 || len(state.Rotation) == 0 {
		t.Fatalf("state %+v", state)
	}
	t.Log("view:\n" + h.m.View())
}
