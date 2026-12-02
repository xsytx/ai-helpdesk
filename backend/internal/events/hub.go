// Package events passes "something changed" signals to open pages
// (GET /api/notifications/stream): a user's own notifications, and changes
// on the site that every page may be showing (posts, reviews, the queue...).
package events

import (
	"sync"
	"time"
)

// Change: what changed on the site, without any text (see
// store.ContentChange). Kind: thread, review, moderation, report,
// map_report, faq, account.
type Change struct {
	Kind     string `json:"kind"`
	ThreadID int64  `json:"thread_id,omitempty"`
	Course   string `json:"course,omitempty"`
}

// Event goes to a page. Without Type: a notification of this user changed,
// about ThreadID. Type "changes": Changes happened on the site.
type Event struct {
	Type     string   `json:"type,omitempty"`
	ThreadID int64    `json:"thread_id,omitempty"`
	Changes  []Change `json:"changes,omitempty"`
}

// gather: changes are collected this long and sent as one event, so a burst
// (a busy minute, a bulk action) makes each page reload once, not per row.
const gather = 500 * time.Millisecond

// maxChanges: more different changes than this in one batch are sent as
// "everything changed" kinds only (no ids), to keep events small.
const maxChanges = 50

// Hub keeps the open streams per user. Safe for concurrent use.
type Hub struct {
	mu      sync.Mutex
	subs    map[int64]map[chan Event]struct{}
	pending map[Change]struct{}
	timer   *time.Timer
}

func NewHub() *Hub {
	return &Hub{subs: map[int64]map[chan Event]struct{}{}, pending: map[Change]struct{}{}}
}

// Subscribe opens a stream for userID; call cancel when the page goes away.
func (h *Hub) Subscribe(userID int64) (<-chan Event, func()) {
	ch := make(chan Event, 16)
	h.mu.Lock()
	if h.subs[userID] == nil {
		h.subs[userID] = map[chan Event]struct{}{}
	}
	h.subs[userID][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs[userID], ch)
		if len(h.subs[userID]) == 0 {
			delete(h.subs, userID)
		}
		h.mu.Unlock()
	}
}

// Publish tells every open page of userID that one of its notifications
// changed. A page that is behind just misses this one (it refreshes
// everything on the next event anyway).
func (h *Hub) Publish(userID, threadID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.sendTo(userID, Event{ThreadID: threadID})
}

// Changed records a change on the site; every open page hears about it
// within gather. A mute/ban (kind account) goes only to that user's pages.
func (h *Hub) Changed(kind string, threadID int64, course string, userID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if kind == "account" {
		h.sendTo(userID, Event{Type: "changes", Changes: []Change{{Kind: kind}}})
		return
	}
	h.pending[Change{Kind: kind, ThreadID: threadID, Course: course}] = struct{}{}
	if h.timer == nil {
		h.timer = time.AfterFunc(gather, h.flush)
	}
}

func (h *Hub) flush() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.timer = nil
	if len(h.pending) == 0 {
		return
	}
	changes := make([]Change, 0, len(h.pending))
	if len(h.pending) > maxChanges {
		kinds := map[string]struct{}{}
		for c := range h.pending {
			kinds[c.Kind] = struct{}{}
		}
		for k := range kinds {
			changes = append(changes, Change{Kind: k})
		}
	} else {
		for c := range h.pending {
			changes = append(changes, c)
		}
	}
	h.pending = map[Change]struct{}{}
	ev := Event{Type: "changes", Changes: changes}
	for uid := range h.subs {
		h.sendTo(uid, ev)
	}
}

// sendTo: h.mu held. A full stream (a slow page) skips the event.
func (h *Hub) sendTo(userID int64, ev Event) {
	for ch := range h.subs[userID] {
		select {
		case ch <- ev:
		default:
		}
	}
}
