//go:build !windows

package player

import "syscall"

// Elsewhere mpv is a single process.
func joinKillJob() {}

func killTree(pid int) { _ = syscall.Kill(pid, syscall.SIGKILL) }
