// Package tui is the terminal console: the station strip, the substation list,
// prompts and keys. It ties the radio (core), the player (mpv) and the store together,
// as src/main.ts and src/ui.ts do on the web.
package tui

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	tea "github.com/charmbracelet/bubbletea"

	"radiofocus/internal/core"
	"radiofocus/internal/player"
	"radiofocus/internal/store"
)

const (
	stallAfter  = 20 * time.Second       // a source stuck tuning this long is skipped
	tuneDelay   = 400 * time.Millisecond // passing over a station on the way to another doesn't load it
	listIdle    = 2 * time.Second        // the substation list hides after this
	noteFor     = 2200 * time.Millisecond
	removeGrace = 3 * time.Second
)

type status string

const (
	stIdle    status = "idle"
	stTuning  status = "tuning"
	stPlaying status = "playing"
	stPaused  status = "paused"
)

type promptMode int

const (
	noPrompt promptMode = iota
	promptAddKind
	promptAddVideo
	promptAddSub
	promptBackup
	promptImport
)

// Extra entries at the bottom of the custom station's list.
var actions = []string{"+ add", "backup"}

// Messages.
type (
	mpvMsg      player.Event
	mpvGoneMsg  struct{}
	clockMsg    time.Time
	tuneMsg     int
	stallMsg    int
	noteDoneMsg int
	listDoneMsg int
	removeDone  int
	lookupMsg   struct {
		src   core.Source
		title string
		err   error
	}
)

type Model struct {
	radio *core.Radio
	pomo  *core.Pomodoro
	mpv   *player.MPV
	store *store.Store
	state store.State
	mine  *core.Station // the custom station, always last on the dial
	quit  bool
	err   error

	status    status
	volume    int
	paused    bool
	title     string       // what mpv says is playing
	playing   *core.Source // the source loaded now, nil when silent
	playKey   string       // station/substation key of what's playing
	loading   bool         // a load was sent and mpv hasn't started it yet
	loadedAny bool         // something from the current load actually opened

	note     string
	listOpen bool
	action   int // highlighted entry in the custom list's actions, -1 for none
	help     bool
	prompt   promptMode
	input    string
	pending  string // a remove waiting for its second "x"
	checking bool   // a yt-dlp lookup is running

	width, height int // terminal size; height 0 until the terminal reports it
	// Sequence numbers so stale timers do nothing.
	tuneSeq, stallSeq, noteSeq, listSeq, removeSeq int
}

func New(radio *core.Radio, mine *core.Station, pomo *core.Pomodoro, mpv *player.MPV, st *store.Store, state store.State, volume int) *Model {
	return &Model{
		radio: radio, mine: mine, pomo: pomo, mpv: mpv, store: st, state: state,
		status: stIdle, volume: volume, action: -1, width: 100,
	}
}

func (m *Model) Init() tea.Cmd {
	return tea.Batch(m.waitMPV(), clock(), m.tune(), m.showList())
}

func clock() tea.Cmd {
	return tea.Tick(250*time.Millisecond, func(t time.Time) tea.Msg { return clockMsg(t) })
}

func (m *Model) waitMPV() tea.Cmd {
	return func() tea.Msg {
		ev, ok := <-m.mpv.Events()
		if !ok {
			return mpvGoneMsg{}
		}
		return mpvMsg(ev)
	}
}

// --- state -----------------------------------------------------------------------

func (m *Model) save() {
	m.state.Station = m.radio.Station().ID
	m.state.Volume = &m.volume
	m.state.Rotation = m.radio.ExportRotation()
	_ = m.store.SaveState(m.state)
}

func (m *Model) rememberSub() {
	if id := m.radio.SubID(); id != "" {
		m.state.Subs[m.radio.Station().ID] = id
	}
	m.save()
}

func (m *Model) flash(text string) tea.Cmd { return m.flashFor(text, noteFor) }

func (m *Model) flashFor(text string, d time.Duration) tea.Cmd {
	m.note = text
	m.noteSeq++
	seq := m.noteSeq
	return tea.Tick(d, func(time.Time) tea.Msg { return noteDoneMsg(seq) })
}

func (m *Model) showList() tea.Cmd {
	if len(m.radio.SubList()) == 0 {
		m.listOpen = false
		m.action = -1
		return nil
	}
	m.listOpen = true
	m.listSeq++
	seq := m.listSeq
	return tea.Tick(listIdle, func(time.Time) tea.Msg { return listDoneMsg(seq) })
}

func (m *Model) hideList() {
	m.listOpen = false
	m.action = -1
}

// --- playback --------------------------------------------------------------------

func (m *Model) setStatus(s status) tea.Cmd {
	m.status = s
	if s != stTuning {
		m.stallSeq++
		return nil
	}
	m.stallSeq++
	seq := m.stallSeq
	return tea.Tick(stallAfter, func(time.Time) tea.Msg { return stallMsg(seq) })
}

// play loads a source for the current station/substation.
func (m *Model) play(src core.Source) tea.Cmd {
	m.playing = &src
	m.playKey = m.radio.Key()
	m.loading, m.loadedAny, m.paused = true, false, false
	m.title = src.Title
	if err := m.mpv.Load(src.URL(), src.Type == core.Playlist); err != nil {
		return m.flash("player: " + err.Error())
	}
	return m.setStatus(stTuning)
}

// tune loads a fresh pick for the current station/substation.
func (m *Model) tune() tea.Cmd {
	next, ok := m.radio.Next()
	m.save()
	if ok {
		return m.play(next)
	}
	m.playing, m.playKey, m.title = nil, "", ""
	_ = m.mpv.Stop()
	cmd := m.setStatus(stIdle)
	if m.radio.Station().Editable {
		// An empty custom station (or substation): silence, and a hint.
		return tea.Batch(cmd, m.flash("empty · press a to add"))
	}
	return tea.Batch(cmd, m.flash("no signal on this station"))
}

// tuneSoon waits a moment before loading, so quickly passing over a station doesn't load it.
func (m *Model) tuneSoon() tea.Cmd {
	m.tuneSeq++
	seq := m.tuneSeq
	return tea.Tick(tuneDelay, func(time.Time) tea.Msg { return tuneMsg(seq) })
}

func (m *Model) onMPV(ev player.Event) tea.Cmd {
	switch ev.Kind {
	case "start-file":
		m.loading = false
	case "file-loaded":
		m.loadedAny = true
	case "playback-restart":
		if !m.paused && m.playing != nil {
			return m.setStatus(stPlaying)
		}
	case "property":
		switch ev.Name {
		case player.PropTitle:
			var t string
			if json.Unmarshal(ev.Data, &t) == nil && t != "" && m.playing != nil {
				// Before the stream opens mpv reports the URL; keep our own label until then.
				if !strings.HasPrefix(t, "http") && !strings.Contains(t, "watch?v=") {
					m.title = t
				}
			}
		case player.PropPause:
			var p bool
			_ = json.Unmarshal(ev.Data, &p)
			m.paused = p
			if p && m.playing != nil {
				return m.setStatus(stPaused)
			}
			if !p && m.status == stPaused {
				return m.setStatus(stPlaying)
			}
		case player.PropBuffing:
			var b bool
			_ = json.Unmarshal(ev.Data, &b)
			if m.playing == nil || m.paused {
				return nil
			}
			if b {
				return m.setStatus(stTuning)
			}
			if m.loadedAny {
				return m.setStatus(stPlaying)
			}
		case player.PropIdle:
			var idle bool
			_ = json.Unmarshal(ev.Data, &idle)
			if !idle || m.loading || m.playing == nil {
				return nil
			}
			// Finished (or failed before it ever opened, which marks it bad).
			if !m.loadedAny {
				m.radio.MarkBad(*m.playing)
			}
			return m.tune()
		}
	}
	return nil
}

// --- update ----------------------------------------------------------------------

func (m *Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width, m.height = msg.Width, msg.Height
	case mpvMsg:
		return m, tea.Batch(m.onMPV(player.Event(msg)), m.waitMPV())
	case mpvGoneMsg:
		m.quit = true
		// Reported by main once the terminal is back (the app's own screen is gone by then).
		m.err = errors.New("mpv stopped unexpectedly")
		return m, tea.Quit
	case clockMsg:
		if phase, changed := m.pomo.Tick(); changed {
			player.Chime(phase == core.Break, m.volume)
		}
		return m, clock()
	case tuneMsg:
		if int(msg) == m.tuneSeq {
			return m, m.tune()
		}
	case stallMsg:
		if int(msg) == m.stallSeq && m.status == stTuning {
			return m, m.tune()
		}
	case noteDoneMsg:
		if int(msg) == m.noteSeq {
			m.note = ""
		}
	case listDoneMsg:
		if int(msg) == m.listSeq {
			m.hideList()
		}
	case removeDone:
		if int(msg) == m.removeSeq {
			m.pending = ""
		}
	case lookupMsg:
		m.checking = false
		return m, m.finishAdd(msg)
	case tea.KeyMsg:
		return m, m.onKey(msg)
	}
	return m, nil
}

func (m *Model) onKey(k tea.KeyMsg) tea.Cmd {
	if k.String() == "ctrl+c" {
		m.quit = true
		return tea.Quit
	}
	if m.prompt != noPrompt {
		return m.onPromptKey(k)
	}
	switch k.String() {
	case "q":
		m.quit = true
		return tea.Quit
	case "?":
		m.help = !m.help
	case "esc":
		m.help = false
		m.hideList()
	case "left":
		return m.turn(-1)
	case "right":
		return m.turn(1)
	case "up":
		return m.moveList(-1)
	case "down":
		return m.moveList(1)
	case "enter":
		if m.action >= 0 {
			return m.runAction(m.action)
		}
	case " ":
		if m.playing != nil {
			_ = m.mpv.TogglePause()
		}
	case "n":
		return m.tune()
	case "-", "_":
		return m.changeVolume(-5)
	case "+", "=":
		return m.changeVolume(5)
	case "p":
		m.pomo.Toggle()
	case "a":
		if m.radio.Station().Editable {
			m.hideList()
			m.openPrompt(promptAddKind)
		}
	case "x":
		if m.radio.Station().Editable {
			return m.remove()
		}
	}
	return nil
}

func (m *Model) turn(delta int) tea.Cmd {
	m.radio.Turn(delta)
	m.save()
	m.hideList()
	return tea.Batch(m.tuneSoon(), m.showList())
}

// moveList: ↑/↓ through the substations; past the last one on the custom station, into its actions.
func (m *Model) moveList(delta int) tea.Cmd {
	if len(m.radio.SubList()) == 0 {
		return nil
	}
	last := len(m.radio.SubList()) - 1
	switch {
	case m.action >= 0:
		m.action += delta
		if m.action >= len(actions) {
			m.action = len(actions) - 1
		}
	case delta > 0 && m.radio.Station().Editable && m.radio.SubIndex() >= last && m.listOpen:
		m.action = 0
	default:
		if m.radio.MoveSub(delta) {
			m.rememberSub()
			return tea.Batch(m.tuneSoon(), m.showList())
		}
	}
	return m.showList()
}

func (m *Model) runAction(i int) tea.Cmd {
	m.hideList()
	if i == 0 {
		m.openPrompt(promptAddKind)
	} else {
		m.openPrompt(promptBackup)
	}
	return nil
}

func (m *Model) changeVolume(delta int) tea.Cmd {
	m.volume = max(0, min(100, m.volume+delta))
	_ = m.mpv.SetVolume(m.volume)
	m.save()
	return nil
}

// --- prompts ---------------------------------------------------------------------

func (m *Model) openPrompt(mode promptMode) {
	m.prompt = mode
	m.input = ""
}

func (m *Model) onPromptKey(k tea.KeyMsg) tea.Cmd {
	key := k.String()
	if key == "esc" {
		m.prompt = noPrompt
		return nil
	}
	switch m.prompt {
	case promptAddKind:
		switch strings.ToLower(key) {
		case "v":
			m.openPrompt(promptAddVideo)
		case "s":
			m.openPrompt(promptAddSub)
		}
		return nil
	case promptBackup:
		switch strings.ToLower(key) {
		case "e":
			m.prompt = noPrompt
			return m.exportCustom()
		case "i":
			m.openPrompt(promptImport)
		}
		return nil
	}

	limit := 200
	if m.prompt == promptAddSub {
		limit = 32
	} else if m.prompt == promptImport {
		limit = 1024
	}
	switch k.Type {
	case tea.KeyBackspace:
		if r := []rune(m.input); len(r) > 0 {
			m.input = string(r[:len(r)-1])
		}
	case tea.KeyEnter:
		mode, text := m.prompt, strings.TrimSpace(m.input)
		m.prompt = noPrompt
		if text == "" {
			return nil
		}
		switch mode {
		case promptAddVideo:
			return m.startAdd(text)
		case promptAddSub:
			return m.addSub(text)
		case promptImport:
			return m.importCustom(text)
		}
	case tea.KeyRunes, tea.KeySpace:
		text := string(k.Runes)
		if k.Type == tea.KeySpace {
			text = " "
		}
		if k.Paste {
			text = strings.Join(strings.Fields(text), " ")
		}
		if r := []rune(m.input + text); len(r) <= limit {
			m.input += text
		}
	}
	return nil
}

// --- custom station --------------------------------------------------------------

func (m *Model) customIndex() int { return len(m.radio.Stations) - 1 }

// editCustom changes the custom station, keeping its selected substation (by id) and saving it.
func (m *Model) editCustom(change func()) {
	at := m.radio.StationIndex()
	m.radio.SetStation(m.customIndex())
	subID := m.radio.SubID()
	change()
	if !m.radio.SetSubID(subID) && m.radio.SubID() != subID {
		m.radio.SetSub(0) // a removed substation falls back to "all"
	}
	m.state.Subs[m.mine.ID] = m.radio.SubID()
	m.radio.SetStation(at)
	_ = m.store.SaveCustom(m.mine)
	m.save()
}

// settleCustom: after the custom station changed, move on if what's playing no longer belongs here.
func (m *Model) settleCustom() tea.Cmd {
	if m.radio.Station() != m.mine {
		return nil
	}
	if m.playing != nil && m.playKey == m.radio.Key() && m.radio.Has(*m.playing) {
		return nil
	}
	return m.tune()
}

func (m *Model) startAdd(text string) tea.Cmd {
	src, ok := core.ParseYouTube(text)
	if !ok {
		return m.flash("not a youtube link")
	}
	m.checking = true
	return tea.Batch(m.flashFor("checking…", time.Minute), func() tea.Msg {
		title, err := player.Lookup(src)
		return lookupMsg{src: src, title: title, err: err}
	})
}

func (m *Model) finishAdd(res lookupMsg) tea.Cmd {
	if res.err != nil {
		return m.flashFor("can’t play that: "+res.err.Error(), 4*time.Second)
	}
	src := res.src
	src.Title = res.title
	var where string
	var added bool
	m.editCustom(func() {
		sub := core.TargetSub(m.mine, m.radio.SubID())
		where = sub.Name
		added = core.AddVideo(sub, src)
	})
	if !added {
		return m.flash("already in " + where)
	}
	var cmd tea.Cmd
	// Nothing from this list playing yet (it was empty): start the new video.
	if m.radio.Station() == m.mine && m.playKey != m.radio.Key() {
		cmd = m.play(src)
	}
	msg := "added to " + where
	if src.Title != "" {
		msg = "added: " + src.Title
	}
	return tea.Batch(cmd, m.flashFor(msg, 3*time.Second))
}

func (m *Model) addSub(name string) tea.Cmd {
	var sub *core.Substation
	m.editCustom(func() { sub = core.AddSub(m.mine, name) })
	if m.radio.Station() == m.mine {
		m.radio.SetSubID(sub.ID)
		m.rememberSub()
	}
	// Ask for its first link straight away.
	m.openPrompt(promptAddVideo)
	return m.showList()
}

// remove: "x" on the custom station removes the substation picked in the open
// list, else the playing video. A second "x" confirms.
func (m *Model) remove() tea.Cmd {
	short := func(t string) string {
		if r := []rune(t); len(r) > 28 {
			return string(r[:27]) + "…"
		}
		return t
	}
	var id, label string
	var run func()
	var keepList tea.Cmd
	if m.listOpen && m.action < 0 && m.radio.SubIndex() > 0 {
		sub := m.radio.Substation()
		id, label = "sub:"+sub.ID, `remove substation "`+short(sub.Name)+`"? x again`
		run = func() { m.editCustom(func() { core.RemoveSub(m.mine, sub.ID) }) }
		keepList = m.showList() // keep the list up for the second x
	} else {
		if m.playing == nil || !strings.HasPrefix(m.playKey, m.mine.ID+"/") {
			return m.flash("nothing to remove")
		}
		src := *m.playing
		name := src.ID
		if m.title != "" {
			name = m.title
		}
		id, label = "video:"+src.ID, `remove "`+short(name)+`"? x again`
		run = func() { m.editCustom(func() { core.RemoveVideo(m.mine, src.ID) }) }
	}
	if m.pending == id {
		m.pending = ""
		run()
		return tea.Batch(m.settleCustom(), m.flash("removed"))
	}
	m.pending = id
	m.removeSeq++
	seq := m.removeSeq
	return tea.Batch(keepList, m.flashFor(label, removeGrace),
		tea.Tick(removeGrace, func(time.Time) tea.Msg { return removeDone(seq) }))
}

func (m *Model) exportCustom() tea.Cmd {
	any := false
	for _, s := range m.mine.Substations {
		any = any || len(s.Sources) > 0
	}
	if !any {
		return m.flash("nothing to export yet")
	}
	path, err := store.ExportCustom(m.mine, "radio-focus-custom.json")
	if err != nil {
		return m.flashFor("export failed: "+err.Error(), 4*time.Second)
	}
	return m.flashFor("exported to "+path, 5*time.Second)
}

func (m *Model) importCustom(path string) tea.Cmd {
	path = strings.Trim(path, `"'`) // "Copy as path" on Windows adds quotes
	if strings.HasPrefix(path, "~") {
		if home, err := os.UserHomeDir(); err == nil {
			path = filepath.Join(home, path[1:])
		}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return m.flashFor("can’t read that file", 3*time.Second)
	}
	if !json.Valid(data) {
		return m.flashFor("that file isn’t valid json", 3*time.Second)
	}
	var added int
	var ok bool
	m.editCustom(func() { added, ok = core.MergeCustom(m.mine, data) })
	if !ok {
		return m.flashFor("not a custom station file", 3*time.Second)
	}
	plural := "s"
	if added == 1 {
		plural = ""
	}
	return tea.Batch(m.settleCustom(), m.flashFor("imported "+itoa(added)+" video"+plural, 3*time.Second))
}

// Err is why the console stopped, when it wasn't the user quitting.
func (m *Model) Err() error { return m.err }
