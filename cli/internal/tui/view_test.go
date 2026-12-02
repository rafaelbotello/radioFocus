package tui

import (
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"

	"radiofocus/internal/core"
	"radiofocus/internal/stationsdata"
	"radiofocus/internal/store"
)

func TestWindow(t *testing.T) {
	cases := []struct {
		n, sel, room int
		start, end   int
		above, below bool
	}{
		{5, 2, 0, 0, 5, false, false},   // no limit
		{5, 4, 10, 0, 5, false, false},  // fits
		{10, 0, 5, 0, 4, false, true},   // top: 4 rows + ↓
		{10, 9, 5, 6, 10, true, false},  // bottom: ↑ + 4 rows
		{10, 5, 5, 4, 7, true, true},    // middle: ↑ + 3 rows + ↓
		{10, 5, 2, 5, 7, false, false},  // too small for markers
		{10, 9, 1, 9, 10, false, false}, // a single line: the selection
	}
	for _, c := range cases {
		start, end, above, below := window(c.n, c.sel, c.room)
		if start != c.start || end != c.end || above != c.above || below != c.below {
			t.Errorf("window(%d,%d,%d) = %d,%d,%v,%v; want %d,%d,%v,%v",
				c.n, c.sel, c.room, start, end, above, below, c.start, c.end, c.above, c.below)
		}
		if c.room > 0 && c.sel >= 0 && (c.sel < start || c.sel >= end) {
			t.Errorf("window(%d,%d,%d) hides the selection", c.n, c.sel, c.room)
		}
		if shown := end - start + b2i(above) + b2i(below); c.room > 0 && shown > c.room {
			t.Errorf("window(%d,%d,%d) uses %d lines", c.n, c.sel, c.room, shown)
		}
	}
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

// Whatever the window size, the title and the stations stay on screen, and
// the highlighted substation is visible when there's room below them.
func TestViewFitsSmallWindows(t *testing.T) {
	stations, err := core.ParseStations(stationsdata.JSON)
	if err != nil {
		t.Fatal(err)
	}
	radio, _ := core.NewRadio(append(stations, core.EmptyCustom()), nil)
	radio.SetStationID("gaming")
	m := New(radio, radio.Stations[len(radio.Stations)-1], core.NewPomodoro(time.Minute, time.Minute), nil, nil, store.State{}, 70)
	m.title = strings.Repeat("a very long video title ", 10)
	m.listOpen = true

	for _, width := range []int{60, 120} {
		for height := 1; height <= 16; height++ {
			for sel := 0; sel < len(radio.SubList()); sel++ {
				radio.SetSub(sel)
				m.width, m.height = width, height
				lines := strings.Split(m.View(), "\n")
				if len(lines) > height {
					t.Fatalf("%dx%d sel %d: %d lines", width, height, sel, len(lines))
				}
				if !strings.HasPrefix(ansi.Strip(lines[0]), "♪ a very long") || ansi.StringWidth(lines[0]) > width {
					t.Fatalf("%dx%d: title line %q", width, height, ansi.Strip(lines[0]))
				}
				if height >= 2 && !strings.Contains(ansi.Strip(m.View()), "◉ gaming") {
					t.Fatalf("%dx%d: current station not shown", width, height)
				}
				stripLines := len(strings.Split(m.viewStrip(), "\n"))
				if height > 1+stripLines && !strings.Contains(ansi.Strip(m.View()), "▸ "+radio.SubList()[sel]) {
					t.Fatalf("%dx%d sel %d: highlighted substation not shown:\n%s", width, height, sel, ansi.Strip(m.View()))
				}
			}
		}
	}
	m.width, m.height = 120, 9
	radio.SetSub(5)
	t.Log("120x9, sel 5:\n" + ansi.Strip(m.View()))
}
