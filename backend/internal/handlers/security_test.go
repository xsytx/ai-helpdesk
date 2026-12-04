package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"campus-forum/internal/auth"
	"campus-forum/internal/middleware"
	"campus-forum/internal/store"

	"github.com/jackc/pgx/v5"
)

// Security fixes of 2026-12-04. Real database, skipped without TEST_DATABASE_URL.

// securityEnv serves the routes these tests need with the production
// middleware (AuthChecked + CheckSession), not the token-only Auth.
func securityEnv(t *testing.T) *modEnv {
	e := newModEnv(t)
	authMw := middleware.AuthChecked(e.secret, e.h.CheckSession)
	optionalAuthMw := middleware.OptionalAuthChecked(e.secret, e.h.CheckSession)
	mux := http.NewServeMux()
	mux.Handle("GET /api/me", authMw(http.HandlerFunc(e.h.Me)))
	mux.Handle("POST /api/me/password", authMw(http.HandlerFunc(e.h.ChangePassword)))
	mux.Handle("GET /api/threads/{id}", optionalAuthMw(http.HandlerFunc(e.h.GetThread)))
	mux.Handle("POST /api/threads", authMw(http.HandlerFunc(e.h.CreateThread)))
	mux.Handle("POST /api/threads/{id}/report", authMw(http.HandlerFunc(e.h.ReportThread)))
	mux.Handle("POST /api/forgot-password", http.HandlerFunc(e.h.ForgotPassword))
	e.srv.Close()
	e.srv = httptest.NewServer(mux)
	t.Cleanup(e.srv.Close)
	return e
}

func (e *modEnv) exec(sql string, args ...any) {
	e.t.Helper()
	conn, err := pgx.Connect(context.Background(), e.dsn)
	if err != nil {
		e.t.Fatal(err)
	}
	defer conn.Close(context.Background())
	if _, err := conn.Exec(context.Background(), sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

// A password change logs out every older token; the session that changed it
// carries on with the token it gets back.
func TestPasswordChangeEndsOlderSessions(t *testing.T) {
	e := securityEnv(t)
	u := e.user("user")
	hash, salt, _ := auth.HashPassword("old-password-1")
	e.exec(`UPDATE users SET password_hash = $2, salt = $3 WHERE id = $1`, u.id, hash, salt)
	other := u // "another device", same old token

	time.Sleep(1100 * time.Millisecond) // tokens count whole seconds
	code, out := e.call(u, "POST", "/api/me/password", map[string]any{"current_password": "old-password-1", "new_password": "new-password-2"})
	if code != http.StatusOK {
		t.Fatalf("change password: %d %v", code, out)
	}
	fresh, _ := out["token"].(string)
	if fresh == "" {
		t.Fatal("the change must hand back a new token")
	}
	if code, out := e.call(other, "GET", "/api/me", nil); code != http.StatusUnauthorized || out["code"] != "session_ended" {
		t.Fatalf("an older token must be refused after the change: %d %v", code, out)
	}
	u.token = fresh
	if code, out := e.call(u, "GET", "/api/me", nil); code != http.StatusOK {
		t.Fatalf("the new token must work: %d %v", code, out)
	}
}

// A ban applies to tokens handed out before it, on every signed-in route.
func TestBanRefusesExistingToken(t *testing.T) {
	e := securityEnv(t)
	u := e.user("user")
	e.exec(`UPDATE users SET banned_at = now(), ban_until = NULL, ban_reason = 'spam' WHERE id = $1`, u.id)
	code, out := e.call(u, "POST", "/api/threads", map[string]any{"title": "Where is the library?", "body": "Looking for it"})
	if code != http.StatusForbidden || out["code"] != "banned" {
		t.Fatalf("banned token: %d %v", code, out)
	}
}

// Reporting a hidden post must not reveal it; a student gets a receipt, not
// the staff view of the report.
func TestReportOnlyVisiblePosts(t *testing.T) {
	e := securityEnv(t)
	author, reader := e.user("user"), e.user("user")
	_, held := e.call(author, "POST", "/api/threads", map[string]any{"title": "MAYBE a secret title", "body": "MAYBE a secret body"})
	heldID := num(held["id"])
	e.waitStatus("thread", heldID, "held")
	if code, out := e.call(reader, "POST", fmt.Sprintf("/api/threads/%d/report", heldID), map[string]any{"reason": "x"}); code != http.StatusNotFound {
		t.Fatalf("report on a held post: %d %v", code, out)
	}
	_, ok := e.call(author, "POST", "/api/threads", map[string]any{"title": "Where is the canteen?", "body": "Asking for a friend"})
	okID := num(ok["id"])
	e.waitStatus("thread", okID, "ok")
	code, out := e.call(reader, "POST", fmt.Sprintf("/api/threads/%d/report", okID), map[string]any{"reason": "x"})
	if code != http.StatusCreated {
		t.Fatalf("report on a visible post: %d %v", code, out)
	}
	if _, leaked := out["preview"]; leaked {
		t.Fatalf("a student's report receipt must not carry the preview: %v", out)
	}
}

// A verdict about one text never applies to a newer edit.
func TestStaleVerdictIsDropped(t *testing.T) {
	e := securityEnv(t)
	u := e.user("user")
	_, th := e.call(u, "POST", "/api/threads", map[string]any{"title": "Dorm question", "body": "Harmless first text"})
	id := num(th["id"])
	e.waitStatus("thread", id, "ok")
	e.exec(`UPDATE threads SET moderation_status = 'checking', body = 'edited text' WHERE id = $1`, id)
	old := store.PostToCheck{Kind: "thread", ID: id, UserID: u.id, Title: "Dorm question", Body: "Harmless first text"}
	if err := e.pg.FinishPostCheck(context.Background(), old, "ok"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("an old text's verdict must be dropped, got %v", err)
	}
	if st, _ := e.pg.PostModerationStatus(context.Background(), "thread", id); st != "checking" {
		t.Fatalf("status %q, want still checking", st)
	}
	old.Body = "edited text"
	if err := e.pg.FinishPostCheck(context.Background(), old, "ok"); err != nil {
		t.Fatalf("the current text's verdict: %v", err)
	}
}

// Without SMTP, reset and sign-up codes are handed back only on localhost.
func TestDevCodesOnlyOnLocalhost(t *testing.T) {
	e := securityEnv(t)
	u := e.user("user")
	email := u.name + "@sdu.edu.kz"
	ask := func() map[string]any {
		_, out := e.call(modUser{}, "POST", "/api/forgot-password", map[string]any{"email": email})
		return out
	}
	e.h.BaseURL = "https://helpdesk.example"
	if out := ask(); out["dev_reset_code"] != nil {
		t.Fatalf("a public server must never hand back the reset code: %v", out)
	}
	e.h.BaseURL = "http://localhost:3000"
	if out := ask(); out["dev_reset_code"] == nil {
		t.Fatalf("a laptop without SMTP should hand it back: %v", out)
	}
}
