//go:build !windows

package player

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"time"
)

func ipcAddress() string {
	return filepath.Join(os.TempDir(), fmt.Sprintf("radiofocus-%d.sock", pid()))
}

func dialIPC(addr string, timeout time.Duration) (net.Conn, error) {
	return net.DialTimeout("unix", addr, timeout)
}

func cleanupAddress(addr string) { _ = os.Remove(addr) }
