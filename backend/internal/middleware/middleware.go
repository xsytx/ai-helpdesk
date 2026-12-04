package middleware

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"

	"campus-forum/internal/auth"
)

type ctxKey string

const userIDKey ctxKey = "userID"

// SessionCheck decides whether a valid token's account may still act (it
// exists, isn't banned, its password hasn't changed since the token was
// issued). nil = yes; a *Rejection says what to answer instead, any other
// error is answered 500.
type SessionCheck func(ctx context.Context, c *auth.Claims) error

// Rejection is a SessionCheck's answer: an HTTP status and a JSON body.
type Rejection struct {
	Status int
	Body   any
}

func (r *Rejection) Error() string { return http.StatusText(r.Status) }

// Auth extracts and validates the Bearer token, requiring authentication.
// It checks the token alone; AuthChecked also asks the database.
func Auth(secret []byte) func(http.Handler) http.Handler {
	return AuthChecked(secret, nil)
}

// AuthChecked is Auth plus check (nil = none) on every request, so a ban or
// a password change takes effect at once for tokens already handed out.
func AuthChecked(secret []byte, check SessionCheck) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := r.Header.Get("Authorization")
			if !strings.HasPrefix(h, "Bearer ") {
				http.Error(w, `{"error":"missing bearer token"}`, http.StatusUnauthorized)
				return
			}
			tok := strings.TrimPrefix(h, "Bearer ")
			claims, err := auth.ParseToken(secret, tok)
			if err != nil {
				http.Error(w, `{"error":"invalid or expired token"}`, http.StatusUnauthorized)
				return
			}
			if check != nil {
				if err := check(r.Context(), claims); err != nil {
					var rej *Rejection
					if !errors.As(err, &rej) {
						rej = &Rejection{Status: http.StatusInternalServerError, Body: map[string]string{"error": "could not check the session"}}
					}
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(rej.Status)
					_ = json.NewEncoder(w).Encode(rej.Body)
					return
				}
			}
			ctx := context.WithValue(r.Context(), userIDKey, claims.UserID)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// OptionalAuth extracts a user id from the token if present, but does not require it.
func OptionalAuth(secret []byte) func(http.Handler) http.Handler {
	return OptionalAuthChecked(secret, nil)
}

// OptionalAuthChecked is OptionalAuth plus check: a token it refuses counts
// as no token (the page is shown as to a visitor).
func OptionalAuthChecked(secret []byte, check SessionCheck) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := r.Header.Get("Authorization")
			if strings.HasPrefix(h, "Bearer ") {
				if claims, err := auth.ParseToken(secret, strings.TrimPrefix(h, "Bearer ")); err == nil &&
					(check == nil || check(r.Context(), claims) == nil) {
					r = r.WithContext(context.WithValue(r.Context(), userIDKey, claims.UserID))
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

// UserID reads the authenticated user id set by Auth/OptionalAuth, if any.
func UserID(r *http.Request) (int64, bool) {
	v := r.Context().Value(userIDKey)
	if v == nil {
		return 0, false
	}
	id, ok := v.(int64)
	return id, ok
}

// CORS allows the static frontend (possibly served from a different origin
// during development) to call the API. allowedOrigin is normally "*" for
// local dev; set CORS_ALLOWED_ORIGIN to lock it down for a real deployment.
func CORS(allowedOrigin string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
			w.Header().Set("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// Logging is a minimal request logger.
func Logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request) string {
	if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
		return strings.TrimSpace(strings.Split(fwd, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
