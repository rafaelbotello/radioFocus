//go:build windows

package player

import (
	"os"
	"os/exec"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// treeMPV lists the mpv.exe processes started (directly or not) by pid.
func treeMPV(pid uint32) []uint32 {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(snap)
	children := map[uint32][]uint32{}
	names := map[uint32]string{}
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err := windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		children[e.ParentProcessID] = append(children[e.ParentProcessID], e.ProcessID)
		names[e.ProcessID] = windows.UTF16ToString(e.ExeFile[:])
	}
	var out []uint32
	var walk func(uint32)
	walk = func(p uint32) {
		for _, c := range children[p] {
			if names[c] == "mpv.exe" {
				out = append(out, c)
			}
			walk(c)
		}
	}
	walk(pid)
	return out
}

func alive(pid uint32) bool {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	var code uint32
	return windows.GetExitCodeProcess(h, &code) == nil && code == 259 // STILL_ACTIVE
}

// If radiofocus is killed outright, the job object takes mpv (and the
// player it launches) down with it.
func TestLiveCrashStopsMPV(t *testing.T) {
	if os.Getenv("RADIOFOCUS_HELPER") == "1" {
		if _, err := Start(0); err != nil {
			os.Exit(3)
		}
		time.Sleep(time.Minute)
		return
	}
	live(t)
	cmd := exec.Command(os.Args[0], "-test.run", "^TestLiveCrashStopsMPV$")
	cmd.Env = append(os.Environ(), "RADIOFOCUS_HELPER=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	helper := uint32(cmd.Process.Pid)
	var pids []uint32
	deadline := time.Now().Add(15 * time.Second)
	for len(pids) == 0 && time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
		pids = treeMPV(helper)
	}
	time.Sleep(2 * time.Second) // let a launcher start the real player
	pids = treeMPV(helper)
	if len(pids) == 0 {
		t.Fatal("mpv never started")
	}
	t.Logf("mpv processes under radiofocus: %v", pids)
	_ = cmd.Process.Kill()
	_ = cmd.Wait()
	time.Sleep(2 * time.Second)
	for _, p := range pids {
		if alive(p) {
			t.Errorf("mpv %d still running after radiofocus was killed", p)
		}
	}
}
