package player

import (
	"context"
	"errors"
	"os/exec"
	"strings"
	"time"

	"radiofocus/internal/core"
)

// Lookup asks yt-dlp whether a source exists and returns its title.
func Lookup(src core.Source) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	args := []string{"--skip-download", "--no-warnings", "--print", "title", "--no-playlist"}
	if src.Type == core.Playlist {
		args = []string{"--skip-download", "--no-warnings", "--flat-playlist",
			"--playlist-items", "1", "--print", "playlist_title"}
	}
	cmd := exec.CommandContext(ctx, "yt-dlp", append(args, src.URL())...)
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return "", errors.New("youtube took too long to answer")
	}
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) && len(ee.Stderr) > 0 {
			msg := strings.TrimSpace(string(ee.Stderr))
			msg = strings.TrimPrefix(msg[strings.LastIndex(msg, "\n")+1:], "ERROR: ")
			return "", errors.New(msg)
		}
		return "", err
	}
	title := strings.TrimSpace(strings.SplitN(string(out), "\n", 2)[0])
	if title == "" || title == "NA" {
		return "", nil
	}
	return title, nil
}
