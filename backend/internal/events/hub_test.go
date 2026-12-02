package events

import (
	"testing"
	"time"
)

func next(t *testing.T, ch <-chan Event) Event {
	t.Helper()
	select {
	case ev := <-ch:
		return ev
	case <-time.After(2 * time.Second):
		t.Fatal("no event")
	}
	return Event{}
}

func none(t *testing.T, ch <-chan Event) {
	t.Helper()
	select {
	case ev := <-ch:
		t.Fatalf("unexpected event %+v", ev)
	case <-time.After(gather + 200*time.Millisecond):
	}
}

// A burst of changes reaches every page once, gathered, without repeats.
func TestChangesAreGatheredForEveryone(t *testing.T) {
	h := NewHub()
	a, stopA := h.Subscribe(1)
	defer stopA()
	b, stopB := h.Subscribe(2)
	defer stopB()
	h.Changed("thread", 7, "", 0)
	h.Changed("thread", 7, "", 0)
	h.Changed("review", 0, "CSS 331", 0)
	for _, ch := range []<-chan Event{a, b} {
		ev := next(t, ch)
		if ev.Type != "changes" || len(ev.Changes) != 2 {
			t.Fatalf("event %+v, want 2 gathered changes", ev)
		}
		none(t, ch)
	}
}

// A mute or ban is told only to that student's pages.
func TestAccountChangeOnlyToThatUser(t *testing.T) {
	h := NewHub()
	me, stopMe := h.Subscribe(1)
	defer stopMe()
	other, stopOther := h.Subscribe(2)
	defer stopOther()
	h.Changed("account", 0, "", 1)
	if ev := next(t, me); ev.Type != "changes" || ev.Changes[0].Kind != "account" {
		t.Fatalf("event %+v", ev)
	}
	none(t, other)
}

// Too many different changes at once are sent as kinds only.
func TestManyChangesBecomeKinds(t *testing.T) {
	h := NewHub()
	ch, stop := h.Subscribe(1)
	defer stop()
	for i := int64(1); i <= maxChanges+5; i++ {
		h.Changed("thread", i, "", 0)
	}
	ev := next(t, ch)
	if len(ev.Changes) != 1 || ev.Changes[0] != (Change{Kind: "thread"}) {
		t.Fatalf("event %+v, want one kind-only change", ev)
	}
}
