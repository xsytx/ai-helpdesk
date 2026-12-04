package middleware

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func call(h http.Handler, r *http.Request) int {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Code
}

func login(email, ip string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, "/api/login", strings.NewReader(`{"email":"`+email+`","password":"x"}`))
	r.RemoteAddr = ip + ":1234"
	return r
}

// A room of students on one campus address logs in at once: each e-mail has
// its own bucket, so nobody is refused because of the others.
func TestByEmailSeparatesStudentsOnOneAddress(t *testing.T) {
	h := RateLimitBy(0.2, 2, ByEmail)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	for i := 0; i < 30; i++ {
		email := "s" + string(rune('a'+i%26)) + string(rune('a'+i/26)) + "@sdu.edu.kz"
		if code := call(h, login(email, "10.1.1.1")); code != http.StatusOK {
			t.Fatalf("student %d refused: %d", i, code)
		}
	}
}

// Guessing one account's password is slowed down from any address.
func TestByEmailLimitsOneAccount(t *testing.T) {
	h := RateLimitBy(0.2, 2, ByEmail)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	codes := []int{
		call(h, login("Victim@sdu.edu.kz", "1.1.1.1")),
		call(h, login("victim@sdu.edu.kz", "2.2.2.2")),
		call(h, login(" victim@SDU.edu.kz ", "3.3.3.3")),
	}
	if codes[0] != 200 || codes[1] != 200 || codes[2] != http.StatusTooManyRequests {
		t.Fatalf("codes = %v, want 200 200 429", codes)
	}
}

// The handler still reads the whole body after the limiter looked at it.
func TestByEmailKeepsBody(t *testing.T) {
	var got string
	h := RateLimitBy(1, 1, ByEmail)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = string(b)
	}))
	call(h, login("a@sdu.edu.kz", "1.1.1.1"))
	if !strings.Contains(got, `"password":"x"`) {
		t.Fatalf("body after limiter = %q", got)
	}
}

// Signed-in writes count per account, not per shared address.
func TestByUserOrIP(t *testing.T) {
	h := RateLimitBy(0.1, 1, ByUserOrIP)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	req := func(uid int64) *http.Request {
		r := httptest.NewRequest(http.MethodPost, "/api/threads", nil)
		r.RemoteAddr = "10.1.1.1:1"
		return r.WithContext(context.WithValue(r.Context(), userIDKey, uid))
	}
	if call(h, req(1)) != 200 || call(h, req(2)) != 200 {
		t.Fatal("two students on one address should both pass")
	}
	if call(h, req(1)) != http.StatusTooManyRequests {
		t.Fatal("the same student again should be limited")
	}
}

// Extra JSON after the object (the handlers read only the first value) can't
// move guesses at one account into another bucket.
func TestByEmailTrailingJSONSameBucket(t *testing.T) {
	plain := httptest.NewRequest(http.MethodPost, "/api/login", strings.NewReader(`{"email":"victim@sdu.edu.kz","password":"x"}`))
	trailing := httptest.NewRequest(http.MethodPost, "/api/login", strings.NewReader(`{"email":"victim@sdu.edu.kz","password":"x"}{}`))
	if a, b := ByEmail(plain), ByEmail(trailing); a != b {
		t.Fatalf("keys differ: %q vs %q", a, b)
	}
}

// A huge fake "e-mail" is limited per address, never kept as a key.
func TestByEmailLongIsPerAddress(t *testing.T) {
	r := login(strings.Repeat("a", 300)+"@x.kz", "9.9.9.9")
	if k := ByEmail(r); k != "ip:9.9.9.9" {
		t.Fatalf("key %q, want the address", k)
	}
}

// A body longer than what the limiter looks at never reaches the handler:
// padding a login (spaces before the JSON) must not move a password guess
// out of its e-mail's bucket and still be accepted.
func TestByEmailRefusesLongBody(t *testing.T) {
	long := strings.Repeat(" ", maxAuthBody) + `{"email":"a@sdu.edu.kz","password":"guess"}`
	r := httptest.NewRequest(http.MethodPost, "/api/login", strings.NewReader(long))
	r.RemoteAddr = "9.9.9.9:1"
	if k := ByEmail(r); k != "ip:9.9.9.9" {
		t.Fatalf("key %q, want the address", k)
	}
	if _, err := io.ReadAll(r.Body); err == nil {
		t.Fatal("the handler must not be able to read an oversized login body")
	}
}

