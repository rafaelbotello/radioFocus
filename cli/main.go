// radiofocus: the terminal version of the lofi console YouTube radio.
// Audio plays through mpv, which fetches YouTube streams with yt-dlp.
package main

import (
	"flag"
	"fmt"
	"os"
	"runtime"
	"time"

	tea "github.com/charmbracelet/bubbletea"

	"radiofocus/internal/core"
	"radiofocus/internal/player"
	"radiofocus/internal/stationsdata"
	"radiofocus/internal/store"
	"radiofocus/internal/tui"
)

func main() {
	focus := flag.Float64("focus", 25, "focus length in minutes")
	brk := flag.Float64("break", 5, "break length in minutes")
	flag.Usage = func() {
		fmt.Fprintf(os.Stderr, "usage: radiofocus [--focus MIN] [--break MIN]\n\n")
		flag.PrintDefaults()
	}
	flag.Parse()
	if err := run(minutes(*focus, 25), minutes(*brk, 5)); err != nil {
		fmt.Fprintln(os.Stderr, "radiofocus:", err)
		os.Exit(1)
	}
}

func minutes(v, fallback float64) time.Duration {
	if v <= 0 {
		v = fallback
	}
	return time.Duration(v * float64(time.Minute))
}

func installHint() string {
	switch runtime.GOOS {
	case "windows":
		return "  winget install shinchiro.mpv yt-dlp.yt-dlp      (or: scoop install mpv yt-dlp)"
	case "darwin":
		return "  brew install mpv yt-dlp"
	default:
		return "  sudo apt install mpv && pipx install yt-dlp   (or your package manager)"
	}
}

func run(focus, brk time.Duration) error {
	if missing := player.Check(); len(missing) > 0 {
		return fmt.Errorf("missing %v on PATH. Install with:\n%s", missing, installHint())
	}
	st, err := store.Open()
	if err != nil {
		return fmt.Errorf("config folder: %w", err)
	}

	data := stationsdata.JSON
	if own, ok := st.StationsOverride(); ok {
		data = own
	}
	parsed, err := core.ParseStations(data)
	if err != nil {
		return fmt.Errorf("stations.json: %w", err)
	}
	// The user's own station always sits last on the dial.
	var stations []*core.Station
	for _, s := range parsed {
		if s.ID != core.CustomID {
			stations = append(stations, s)
		}
	}
	mine := st.LoadCustom()
	radio, err := core.NewRadio(append(stations, mine), nil)
	if err != nil {
		return err
	}

	// Restore the last substation picked on each station, then the last station.
	state := st.LoadState()
	for i, s := range radio.Stations {
		if len(s.Substations) == 0 {
			continue
		}
		radio.SetStation(i)
		if id, ok := state.Subs[s.ID]; ok {
			radio.SetSubID(id)
		}
	}
	radio.SetStation(0)
	radio.SetStationID(state.Station)
	radio.ImportRotation(state.Rotation)

	volume := 70
	if state.Volume != nil {
		volume = max(0, min(100, *state.Volume))
	}

	mpv, err := player.Start(volume)
	if err != nil {
		return err
	}
	defer mpv.Close()

	model := tui.New(radio, mine, core.NewPomodoro(focus, brk), mpv, st, state, volume)
	// The alternate screen gives the console a screen of its own, like vim or
	// htop; quitting puts the terminal back as it was.
	if _, err := tea.NewProgram(model, tea.WithAltScreen()).Run(); err != nil {
		return err
	}
	return model.Err()
}
