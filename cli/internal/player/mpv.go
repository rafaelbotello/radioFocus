// Package player runs a headless mpv and drives it over its JSON IPC socket.
// mpv resolves YouTube links itself through yt-dlp.
package player

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"runtime"
	"sync"
	"time"
)

// Event is something mpv reported: an event ("start-file", "end-file",
// "file-loaded", "playback-restart") or a watched property changing
// (Kind "property", with Name and Data).
type Event struct {
	Kind   string
	Reason string // end-file: "eof", "stop", "quit", "error", "redirect"
	Error  string // end-file with reason "error": mpv's message
	Name   string
	Data   json.RawMessage
}

// Watched properties.
const (
	PropTitle   = "media-title"
	PropPause   = "pause"
	PropIdle    = "idle-active"
	PropBuffing = "paused-for-cache"
)

type MPV struct {
	cmd    *exec.Cmd
	conn   net.Conn
	addr   string
	mu     sync.Mutex // guards writes and reqID
	reqID  int
	events chan Event
	done   chan struct{}
}

// Start launches mpv with no video and no window, and connects to it.
func Start(volume int) (*MPV, error) {
	joinKillJob()
	addr := ipcAddress()
	cleanupAddress(addr)
	cmd := exec.Command(mpvBin(),
		"--idle=yes",
		"--no-video",
		"--no-terminal",
		"--force-window=no",
		"--input-ipc-server="+addr,
		"--ytdl=yes",
		"--ytdl-format=bestaudio/best",
		fmt.Sprintf("--volume=%d", volume),
		"--sub-auto=no",
		"--cache=yes",
	)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = nil, nil, nil
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("could not start mpv: %w", err)
	}
	m := &MPV{cmd: cmd, addr: addr, events: make(chan Event, 64), done: make(chan struct{})}
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait(); close(m.done) }()

	// mpv creates the socket a moment after starting.
	deadline := time.Now().Add(10 * time.Second)
	for {
		conn, err := dialIPC(addr, 500*time.Millisecond)
		if err == nil {
			m.conn = conn
			break
		}
		select {
		case err := <-exited:
			return nil, fmt.Errorf("mpv exited at startup: %v", err)
		default:
		}
		if time.Now().After(deadline) {
			killTree(cmd.Process.Pid)
			return nil, fmt.Errorf("could not connect to mpv: %w", err)
		}
		time.Sleep(100 * time.Millisecond)
	}
	go m.read()
	for i, name := range []string{PropTitle, PropPause, PropIdle, PropBuffing} {
		_ = m.send("observe_property", i+1, name)
	}
	return m, nil
}

// Events delivers mpv events. It's closed when mpv exits.
func (m *MPV) Events() <-chan Event { return m.events }

func (m *MPV) read() {
	defer close(m.events)
	sc := bufio.NewScanner(m.conn)
	sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for sc.Scan() {
		var msg struct {
			Event     string          `json:"event"`
			Reason    string          `json:"reason"`
			FileError string          `json:"file_error"`
			Name      string          `json:"name"`
			Data      json.RawMessage `json:"data"`
		}
		if json.Unmarshal(sc.Bytes(), &msg) != nil || msg.Event == "" {
			continue // command replies aren't needed
		}
		ev := Event{Kind: msg.Event, Reason: msg.Reason, Error: msg.FileError}
		if msg.Event == "property-change" {
			ev = Event{Kind: "property", Name: msg.Name, Data: msg.Data}
		}
		select {
		case m.events <- ev:
		case <-m.done:
			return
		}
	}
}

func (m *MPV) send(args ...any) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.conn == nil {
		return errors.New("mpv is not running")
	}
	m.reqID++
	line, err := json.Marshal(map[string]any{"command": args, "request_id": m.reqID})
	if err != nil {
		return err
	}
	_, err = m.conn.Write(append(line, '\n'))
	return err
}

// Load replaces whatever is playing. A playlist is shuffled.
func (m *MPV) Load(url string, shuffle bool) error {
	if err := m.send("set_property", "shuffle", shuffle); err != nil {
		return err
	}
	if err := m.send("set_property", "pause", false); err != nil {
		return err
	}
	return m.send("loadfile", url, "replace")
}

func (m *MPV) TogglePause() error    { return m.send("cycle", "pause") }
func (m *MPV) SetVolume(v int) error { return m.send("set_property", "volume", v) }
func (m *MPV) Stop() error           { return m.send("stop") }

// Close asks mpv to quit, and kills it if it doesn't within a second.
func (m *MPV) Close() {
	_ = m.send("quit")
	select {
	case <-m.done:
	case <-time.After(time.Second):
		killTree(m.cmd.Process.Pid)
		<-m.done
	}
	if m.conn != nil {
		m.conn.Close()
	}
	cleanupAddress(m.addr)
}

// Check reports which of mpv and yt-dlp are missing from PATH.
func Check() []string {
	var missing []string
	for _, bin := range []string{"mpv", "yt-dlp"} {
		if _, err := exec.LookPath(bin); err != nil {
			missing = append(missing, bin)
		}
	}
	return missing
}

func pid() int { return os.Getpid() }

// mpvBin is the mpv to run. On Windows, plain "mpv" finds mpv.com first: a
// console launcher that starts mpv.exe as a second process. Run mpv.exe itself
// when it's there, so there's one process to talk to and stop.
func mpvBin() string {
	if runtime.GOOS == "windows" {
		if path, err := exec.LookPath("mpv.exe"); err == nil {
			return path
		}
	}
	return "mpv"
}
