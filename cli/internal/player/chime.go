package player

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
)

// The same soft two-note chime as the web app (src/chime.ts): rising notes when
// a break starts, falling notes when focus resumes. Generated as a WAV, then
// played by a separate, short-lived mpv so the music keeps going.

const sampleRate = 44100

func chimeWAV(notes [2]float64) []byte {
	const (
		gap   = 0.35 // seconds between notes
		ring  = 1.6  // each note's decay
		total = gap + 1.7
		peak  = 0.25
		att   = 0.02
	)
	n := int(total * sampleRate)
	samples := make([]float64, n)
	for i, freq := range notes {
		start := float64(i) * gap
		for s := int(start * sampleRate); s < n; s++ {
			t := float64(s)/sampleRate - start
			if t > ring {
				break
			}
			// Exponential ramps like the WebAudio gain: 0.0001 → peak → 0.0001.
			var g float64
			if t < att {
				g = 0.0001 * math.Pow(peak/0.0001, t/att)
			} else {
				g = peak * math.Pow(0.0001/peak, (t-att)/(ring-att))
			}
			samples[s] += g * math.Sin(2*math.Pi*freq*t)
		}
	}
	var pcm bytes.Buffer
	for _, v := range samples {
		_ = binary.Write(&pcm, binary.LittleEndian, int16(max(-1, min(1, v))*32767))
	}
	var out bytes.Buffer
	w := func(v any) { _ = binary.Write(&out, binary.LittleEndian, v) }
	out.WriteString("RIFF")
	w(uint32(36 + pcm.Len()))
	out.WriteString("WAVEfmt ")
	w(uint32(16))
	w(uint16(1)) // PCM
	w(uint16(1)) // mono
	w(uint32(sampleRate))
	w(uint32(sampleRate * 2))
	w(uint16(2))
	w(uint16(16))
	out.WriteString("data")
	w(uint32(pcm.Len()))
	out.Write(pcm.Bytes())
	return out.Bytes()
}

// Chime plays the break (rising) or focus (falling) chime in the background.
func Chime(toBreak bool, volume int) {
	notes := [2]float64{987.77, 659.25}
	name := "radiofocus-chime-focus.wav"
	if toBreak {
		notes = [2]float64{659.25, 987.77}
		name = "radiofocus-chime-break.wav"
	}
	path := filepath.Join(os.TempDir(), name)
	if _, err := os.Stat(path); err != nil {
		if os.WriteFile(path, chimeWAV(notes), 0o644) != nil {
			return
		}
	}
	cmd := exec.Command(mpvBin(), "--no-video", "--no-terminal", "--really-quiet",
		fmt.Sprintf("--volume=%d", max(volume, 40)), path)
	if cmd.Start() == nil {
		go func() { _ = cmd.Wait() }()
	}
}
