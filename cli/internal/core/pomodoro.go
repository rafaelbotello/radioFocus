package core

import (
	"fmt"
	"math"
	"time"
)

type Phase string

const (
	Idle  Phase = "idle"
	Focus Phase = "focus"
	Break Phase = "break"
)

// Pomodoro is the focus/break timer. It has no goroutine of its own: the
// front-end calls Tick (a few times a second) and gets told about phase changes.
type Pomodoro struct {
	FocusLen, BreakLen time.Duration
	Now                func() time.Time
	phase              Phase
	endsAt             time.Time
}

func NewPomodoro(focus, brk time.Duration) *Pomodoro {
	return &Pomodoro{FocusLen: focus, BreakLen: brk, Now: time.Now, phase: Idle}
}

func (p *Pomodoro) Phase() Phase { return p.phase }

// Remaining is the time left in the current phase (0 when idle).
func (p *Pomodoro) Remaining() time.Duration {
	if p.phase == Idle {
		return 0
	}
	return max(0, p.endsAt.Sub(p.Now()))
}

// Toggle starts the timer, or stops it if running.
func (p *Pomodoro) Toggle() {
	if p.phase == Idle {
		p.enter(Focus)
	} else {
		p.enter(Idle)
	}
}

func (p *Pomodoro) enter(phase Phase) {
	p.phase = phase
	switch phase {
	case Focus:
		p.endsAt = p.Now().Add(p.FocusLen)
	case Break:
		p.endsAt = p.Now().Add(p.BreakLen)
	}
}

// Tick flips focus ↔ break when the time is up. Returns the new phase and
// true when it changed.
func (p *Pomodoro) Tick() (Phase, bool) {
	if p.phase == Idle || p.Remaining() > 0 {
		return p.phase, false
	}
	if p.phase == Focus {
		p.enter(Break)
	} else {
		p.enter(Focus)
	}
	return p.phase, true
}

// FormatTime renders a duration as mm:ss, rounding seconds up.
func FormatTime(d time.Duration) string {
	total := int(math.Ceil(d.Seconds()))
	return fmt.Sprintf("%02d:%02d", total/60, total%60)
}
