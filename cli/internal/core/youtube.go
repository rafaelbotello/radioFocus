package core

import (
	"net/url"
	"regexp"
	"strings"
)

var (
	videoID    = regexp.MustCompile(`^[\w-]{11}$`)
	playlistID = regexp.MustCompile(`^(PL|OL|UU)[\w-]+$`)
	hasScheme  = regexp.MustCompile(`(?i)^https?://`)
	hostPrefix = regexp.MustCompile(`^(www|m|music)\.`)
)

// ParseYouTube turns a bare 11-character video ID, or links like
// youtube.com/watch?v=ID (also m. / music. / www.), youtu.be/ID,
// youtube.com/live/ID, /shorts/ID, /embed/ID, youtube.com/playlist?list=PL…
// into a Source. Mix links (list=RD…) use their video and ignore the list.
func ParseYouTube(input string) (Source, bool) {
	text := strings.TrimSpace(input)
	if videoID.MatchString(text) {
		return Source{Type: Video, ID: text}, true
	}
	if !hasScheme.MatchString(text) {
		text = "https://" + text
	}
	u, err := url.Parse(text)
	if err != nil || u.Host == "" {
		return Source{}, false
	}
	host := hostPrefix.ReplaceAllString(strings.ToLower(u.Hostname()), "")
	var parts []string
	for _, p := range strings.Split(u.Path, "/") {
		if p != "" {
			parts = append(parts, p)
		}
	}
	part := func(i int) string {
		if i < len(parts) {
			return parts[i]
		}
		return ""
	}

	if host == "youtu.be" {
		if videoID.MatchString(part(0)) {
			return Source{Type: Video, ID: part(0)}, true
		}
		return Source{}, false
	}
	if host != "youtube.com" && host != "youtube-nocookie.com" {
		return Source{}, false
	}

	q := u.Query()
	if v := q.Get("v"); videoID.MatchString(v) {
		return Source{Type: Video, ID: v}, true
	}

	kind, id := part(0), part(1)
	if (kind == "live" || kind == "shorts" || kind == "embed" || kind == "v") && videoID.MatchString(id) {
		t := Video
		if kind == "live" {
			t = Live
		}
		return Source{Type: t, ID: id}, true
	}

	if list := q.Get("list"); playlistID.MatchString(list) {
		return Source{Type: Playlist, ID: list}, true
	}
	return Source{}, false
}
