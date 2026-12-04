package middleware

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// KeyFunc picks whose bucket a request uses.
type KeyFunc func(r *http.Request) string

// ByIP: one bucket per client address. On campus every student shares the
// university's public address, so per-IP limits must stay loose: they only
// stop floods, not a room of students logging in at once.
func ByIP(r *http.Request) string { return "ip:" + clientIP(r) }

// ByUserOrIP: one bucket per signed-in account (Auth must run first), else
// per address. Writes are limited per student, not per campus Wi-Fi.
func ByUserOrIP(r *http.Request) string {
	if uid, ok := UserID(r); ok {
		return "u:" + strconv.FormatInt(uid, 10)
	}
	return ByIP(r)
}

// maxAuthBody: login/registration bodies are tiny; more is not read for the key.
const maxAuthBody = 64 << 10

// maxEmailKey: a longer "e-mail" is not a real one (RFC 5321 allows 254); it is
// limited per address instead, so junk can't make huge keys.
const maxEmailKey = 254

// ByEmail: one bucket per e-mail address in a JSON body ({"email": ...}),
// for login, registration and password reset: guessing one account's
// password is slowed down wherever the attempts come from, while students
// sharing an address don't block each other. The body is put back for the
// handler. No e-mail (or not JSON): per address.
func ByEmail(r *http.Request) string {
	if r.Body == nil {
		return ByIP(r)
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxAuthBody+1))
	if err != nil || len(body) > maxAuthBody {
		// Too big to be a login (or unreadable): the handler gets a body that
		// fails to read, so it answers 400. Padding the JSON past what is
		// looked at here can't move a password guess out of its e-mail's bucket.
		r.Body = struct {
			io.Reader
			io.Closer
		}{errReader{}, r.Body}
		return ByIP(r)
	}
	// The handler reads exactly what was looked at.
	r.Body = struct {
		io.Reader
		io.Closer
	}{bytes.NewReader(body), r.Body}
	// Read like the handlers do (decodeJSON: the first JSON value), so extra
	// data after it ({...}{}) can't move the request to another bucket.
	var v struct {
		Email string `json:"email"`
	}
	email := ""
	if json.NewDecoder(bytes.NewReader(body)).Decode(&v) == nil {
		email = strings.ToLower(strings.TrimSpace(v.Email))
	}
	if email == "" || len(email) > maxEmailKey {
		return ByIP(r)
	}
	return "email:" + email
}

// errReader: a request body that can't be read.
type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, errors.New("request body too large") }

type bucket struct {
	lim  *rate.Limiter
	seen time.Time
}

// idleAfter: a bucket unused this long is dropped (it has long refilled, so a
// new one behaves the same), so keys never pile up in memory.
const idleAfter = 10 * time.Minute

// maxKeys: at most this many buckets per limiter. When an attack fills them
// with new keys, further new keys share one bucket (strict, so it can't be
// used to get around the limit) until idle ones are dropped.
const maxKeys = 50_000

// RateLimit allows rps requests a second per client address, with bursts of
// up to burst (see RateLimitBy).
func RateLimit(rps float64, burst int) func(http.Handler) http.Handler {
	return RateLimitBy(rps, burst, ByIP)
}

// RateLimitBy allows rps requests a second per key, with bursts of up to
// burst; over it the answer is 429. Each call has its own buckets, so route
// groups get separate limits. Limits refill gradually (token bucket), so a
// burst of normal use isn't punished like a fixed window would.
func RateLimitBy(rps float64, burst int, key KeyFunc) func(http.Handler) http.Handler {
	var mu sync.Mutex
	buckets := map[string]*bucket{}
	lastSweep := time.Now()

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			k := key(r)
			now := time.Now()
			mu.Lock()
			if now.Sub(lastSweep) > idleAfter/2 {
				for id, b := range buckets {
					if now.Sub(b.seen) > idleAfter {
						delete(buckets, id)
					}
				}
				lastSweep = now
			}
			b, ok := buckets[k]
			if !ok && len(buckets) >= maxKeys {
				k = "overflow"
				b, ok = buckets[k]
			}
			if !ok {
				b = &bucket{lim: rate.NewLimiter(rate.Limit(rps), burst)}
				buckets[k] = b
			}
			b.seen = now
			allowed := b.lim.AllowN(now, 1)
			mu.Unlock()
			if !allowed {
				http.Error(w, `{"error":"too many requests — slow down and try again shortly"}`, http.StatusTooManyRequests)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
