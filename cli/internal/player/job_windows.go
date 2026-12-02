//go:build windows

package player

import (
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// On Windows, mpv.exe from some installers is a launcher that starts a second
// mpv.exe to do the playing, so killing the process we started can leave the
// music running. radiofocus puts itself in a job object that kills every
// process in it when the last handle closes: mpv and its children inherit the
// job, and all of them stop when radiofocus exits, even if it crashes.

var (
	jobOnce sync.Once
	job     windows.Handle
)

func joinKillJob() {
	jobOnce.Do(func() {
		h, err := windows.CreateJobObject(nil, nil)
		if err != nil {
			return
		}
		info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
		info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
		if _, err := windows.SetInformationJobObject(h, windows.JobObjectExtendedLimitInformation,
			uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
			windows.CloseHandle(h)
			return
		}
		if err := windows.AssignProcessToJobObject(h, windows.CurrentProcess()); err != nil {
			windows.CloseHandle(h)
			return
		}
		job = h // kept open for the life of the process; closing it kills the job
	})
}

// killTree stops mpv and anything it started: the processes are in the job,
// but the job must outlive this call, so terminate them by walking the tree.
func killTree(pid int) {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return
	}
	defer windows.CloseHandle(snap)
	children := map[uint32][]uint32{}
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err := windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		children[e.ParentProcessID] = append(children[e.ParentProcessID], e.ProcessID)
	}
	var kill func(uint32)
	kill = func(p uint32) {
		for _, c := range children[p] {
			kill(c)
		}
		if h, err := windows.OpenProcess(windows.PROCESS_TERMINATE, false, p); err == nil {
			_ = windows.TerminateProcess(h, 1)
			windows.CloseHandle(h)
		}
	}
	kill(uint32(pid))
}
