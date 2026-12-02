//go:build windows

package player

import (
	"fmt"
	"net"
	"time"

	"github.com/Microsoft/go-winio"
)

func ipcAddress() string { return fmt.Sprintf(`\\.\pipe\radiofocus-%d`, pid()) }

func dialIPC(addr string, timeout time.Duration) (net.Conn, error) {
	return winio.DialPipe(addr, &timeout)
}

// Named pipes disappear with the process.
func cleanupAddress(string) {}
