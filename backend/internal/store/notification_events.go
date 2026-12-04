package store

import (
	"context"
	_ "embed"
	"encoding/json"
)

//go:embed migrations/016_notification_events.sql
var notificationEventsSQL string

//go:embed migrations/033_content_events.sql
var contentEventsSQL string

//go:embed migrations/034_security.sql
var securitySQL string

// ContentChange: something on the site changed (033_content_events.sql):
// Kind is thread (a question, its answers or likes), review, moderation,
// report, map_report, faq or account (a mute/ban of UserID). No text.
type ContentChange struct {
	Kind     string `json:"kind"`
	ThreadID int64  `json:"thread_id,omitempty"`
	Course   string `json:"course,omitempty"`
	UserID   int64  `json:"user_id,omitempty"`
}

// ListenNotificationEvents calls onNotification for every notification that
// is created, changed or removed (016_notification_events.sql) and onChange
// for every content change (033_content_events.sql), on one connection,
// until ctx ends or the connection breaks; the caller listens again then.
func (s *PostgresStore) ListenNotificationEvents(ctx context.Context, onNotification func(userID, threadID int64), onChange func(ContentChange)) error {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, "LISTEN notification_events"); err != nil {
		return err
	}
	if _, err := conn.Exec(ctx, "LISTEN content_events"); err != nil {
		return err
	}
	for {
		n, err := conn.Conn().WaitForNotification(ctx)
		if err != nil {
			return err
		}
		switch n.Channel {
		case "content_events":
			var c ContentChange
			if json.Unmarshal([]byte(n.Payload), &c) == nil && c.Kind != "" && onChange != nil {
				onChange(c)
			}
		default:
			var ev struct {
				UserID   int64 `json:"user_id"`
				ThreadID int64 `json:"thread_id"`
			}
			if json.Unmarshal([]byte(n.Payload), &ev) == nil && ev.UserID != 0 {
				onNotification(ev.UserID, ev.ThreadID)
			}
		}
	}
}
