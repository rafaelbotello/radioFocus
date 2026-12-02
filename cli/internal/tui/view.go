package tui

import (
	"strconv"
	"strings"

	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"

	"radiofocus/internal/core"
)

var (
	dim     = lipgloss.NewStyle().Foreground(lipgloss.AdaptiveColor{Light: "245", Dark: "243"})
	on      = lipgloss.NewStyle().Bold(true)
	accent  = lipgloss.NewStyle().Foreground(lipgloss.AdaptiveColor{Light: "130", Dark: "180"})
	focusC  = lipgloss.NewStyle().Foreground(lipgloss.AdaptiveColor{Light: "124", Dark: "210"})
	breakC  = lipgloss.NewStyle().Foreground(lipgloss.AdaptiveColor{Light: "28", Dark: "114"})
	keyC    = lipgloss.NewStyle().Foreground(lipgloss.AdaptiveColor{Light: "130", Dark: "180"}).Bold(true)
	listBox = lipgloss.NewStyle().PaddingLeft(1)
)

var statusIcon = map[status]string{
	stIdle:    "·",
	stTuning:  "~",
	stPlaying: "▶",
	stPaused:  "❚❚",
}

var controls = [][2]string{
	{"← →", "change station"},
	{"↑ ↓", "substation"},
	{"space", "pause / resume"},
	{"n", "next"},
	{"− +", "volume"},
	{"p", "focus timer"},
	{"a x", "add / remove (custom)"},
	{"?", "controls · esc closes"},
	{"q", "quit"},
}

func itoa(n int) string { return strconv.Itoa(n) }

func (m *Model) View() string {
	if m.quit {
		return ""
	}
	// Top to bottom: what's playing (or a prompt), the strip, then anything that
	// opens (the substation list, the key list) drops down below it, so the
	// lines above never move.
	lines := []string{ansi.Truncate(m.viewLine(), max(m.width, 20), "…")}
	lines = append(lines, strings.Split(m.viewStrip(), "\n")...)
	if m.listOpen {
		room := 0 // no limit until the terminal reports its size
		if m.height > 0 {
			room = max(1, m.height-len(lines))
		}
		lines = append(lines, m.viewList(room)...)
	}
	if m.help {
		lines = append(lines, "")
		lines = append(lines, strings.Split(m.viewHelp(), "\n")...)
	}
	// Taller than the window: drop lines from the bottom. Otherwise the
	// terminal would keep the bottom and push the title and stations off the top.
	if m.height > 0 && len(lines) > m.height {
		lines = lines[:m.height]
	}
	return strings.Join(lines, "\n")
}

// window picks which of n rows to show in room lines, keeping sel in view.
// It returns the visible range and whether rows are hidden above / below,
// with a line of room spent on each "more" marker.
func window(n, sel, room int) (start, end int, above, below bool) {
	if room <= 0 || n <= room {
		return 0, n, false, false
	}
	if room < 3 {
		// No space for markers: just the selected row (and a neighbour).
		start = max(0, min(sel, n-room))
		return start, start + room, false, false
	}
	span := room - 2 // assume both markers, then give back what isn't needed
	start = max(0, min(sel-span/2, n-span))
	end = start + span
	above, below = start > 0, end < n
	if !above {
		end = min(n, end+1)
		below = end < n
	}
	if !below {
		start = max(0, start-1)
		above = start > 0
	}
	return start, end, above, below
}

// viewStrip: the dial and the readout, wrapped to the terminal width.
func (m *Model) viewStrip() string {
	var parts []string
	subs := m.radio.SubList()
	for i, st := range m.radio.Stations {
		if i == m.radio.StationIndex() {
			label := "◉ " + st.Name
			if len(subs) > 0 {
				label += accent.Render(" › " + subs[m.radio.SubIndex()])
			}
			parts = append(parts, on.Render(label))
		} else {
			parts = append(parts, dim.Render("○ "+st.Name))
		}
	}
	pomo := dim.Render("p focus")
	switch m.pomo.Phase() {
	case core.Focus:
		pomo = focusC.Render("focus " + core.FormatTime(m.pomo.Remaining()))
	case core.Break:
		pomo = breakC.Render("break " + core.FormatTime(m.pomo.Remaining()))
	}
	readout := []string{statusIcon[m.status], "vol " + itoa(m.volume), pomo, dim.Render("?")}

	// Wrap: stations flow across lines, the readout stays together at the end.
	width := max(m.width, 40)
	var lines []string
	line := ""
	add := func(piece string, sep string) {
		if line != "" && lipgloss.Width(line+sep+piece) > width {
			lines = append(lines, line)
			line = piece
			return
		}
		if line == "" {
			line = piece
		} else {
			line += sep + piece
		}
	}
	for _, p := range parts {
		add(p, "  ")
	}
	add(strings.Join(readout, "  "), "    ")
	lines = append(lines, line)
	return strings.Join(lines, "\n")
}

// viewList: the current station's substations (and the custom actions),
// dropping down below the strip. With room > 0 it fits in that many lines,
// scrolling to keep the highlighted entry in view.
func (m *Model) viewList(room int) []string {
	subs := m.radio.SubList()
	var rows []string
	for i, name := range subs {
		if i == m.radio.SubIndex() {
			mark := "▸ "
			if m.action >= 0 {
				mark = "  "
			}
			rows = append(rows, on.Render(mark+name))
		} else {
			rows = append(rows, dim.Render("  "+name))
		}
	}
	if m.radio.Station().Editable {
		for i, name := range actions {
			if i == m.action {
				rows = append(rows, accent.Render("▸ "+name))
			} else {
				rows = append(rows, dim.Render("  "+name))
			}
		}
	}
	// Line the list up under the current station's name.
	indent := 0
	for i, st := range m.radio.Stations {
		if i == m.radio.StationIndex() {
			break
		}
		indent += lipgloss.Width("○ "+st.Name) + 2
	}
	if indent > max(m.width, 40)-24 {
		indent = 0 // the station sits on a wrapped line; keep it simple
	}

	sel := m.radio.SubIndex()
	if m.action >= 0 {
		sel = len(subs) + m.action
	}
	start, end, above, below := window(len(rows), sel, room)
	var shown []string
	if above {
		shown = append(shown, dim.Render("  ↑ "+itoa(start)+" more"))
	}
	shown = append(shown, rows[start:end]...)
	if below {
		shown = append(shown, dim.Render("  ↓ "+itoa(len(rows)-end)+" more"))
	}
	return strings.Split(listBox.MarginLeft(indent).Render(strings.Join(shown, "\n")), "\n")
}

// viewLine: the prompt when one is open, else a message, else what's playing.
func (m *Model) viewLine() string {
	choice := func(label string, opts ...string) string {
		var s []string
		for _, o := range opts {
			s = append(s, keyC.Render("["+o[:1]+"]")+o[1:])
		}
		return label + ": " + strings.Join(s, "  ")
	}
	input := func(placeholder string) string {
		text := m.input
		if r := []rune(text); len(r) > 60 {
			text = "…" + string(r[len(r)-59:])
		}
		if text == "" {
			return "> " + dim.Render(placeholder) + "_"
		}
		return "> " + text + "_"
	}
	switch m.prompt {
	case promptAddKind:
		return choice("add", "video", "substation") + dim.Render("   esc cancels")
	case promptBackup:
		return choice("backup", "export", "import") + dim.Render("   esc cancels")
	case promptAddVideo:
		return input("paste link")
	case promptAddSub:
		return input("substation name")
	case promptImport:
		return input("path to radio-focus-custom.json")
	}
	if m.note != "" {
		return accent.Render(m.note)
	}
	if m.title != "" {
		return dim.Render("♪ " + m.title)
	}
	return ""
}

func (m *Model) viewHelp() string {
	var rows []string
	for _, c := range controls {
		rows = append(rows, keyC.Render(lipgloss.NewStyle().Width(7).Render(c[0]))+" "+c[1])
	}
	return strings.Join(rows, "\n")
}
