package handlers

import (
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"campus-forum/internal/models"
)

type publicProfile struct {
	ID            int64     `json:"id"`
	DisplayName   string    `json:"display_name"`
	Major         string    `json:"major"`
	Bio           string    `json:"bio"`
	EmailVerified bool      `json:"email_verified"`
	CreatedAt     time.Time `json:"created_at"`
	Avatar        string    `json:"avatar"`
	// Staff is true for admins/moderators (shown as a badge).
	Staff bool `json:"staff"`
	// Questions: visible questions they asked.
	Questions  int               `json:"questions"`
	Reputation models.Reputation `json:"reputation"`
}

// GetUserProfile returns the public profile of any user by id — no email,
// unlike /api/me, since other users' addresses aren't anyone else's
// business. EmailVerified is exposed, though: it shows as a small
// "Verified" badge (proof of a real @sdu.edu.kz address) without
// revealing what that address actually is.
func (h *Handlers) GetUserProfile(w http.ResponseWriter, r *http.Request) {
	id, err := pathInt64(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid user id")
		return
	}
	u, err := h.Store.GetUserByID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	_, questions, err := h.Store.ListThreadsByUser(r.Context(), id, 1, 1)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not load the profile")
		return
	}
	reps, err := h.Store.Reputation(r.Context(), []int64{id})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not load the profile")
		return
	}
	writeJSON(w, http.StatusOK, publicProfile{
		ID:            u.ID,
		DisplayName:   u.DisplayName,
		Major:         u.Major,
		Bio:           u.Bio,
		EmailVerified: u.EmailVerifiedAt != nil,
		CreatedAt:     u.CreatedAt,
		Avatar:        u.Avatar,
		Staff:         u.Role == "admin" || u.Role == "moderator",
		Questions:     questions,
		Reputation:    reps[id],
	})
}

// usernameRe is the username rule of the sign-up form (isValidUsername in
// the website's shared/lib/format.ts): 3-20 letters of any alphabet, digits,
// "_", "." or "-", no spaces. Keep the two in step.
var usernameRe = regexp.MustCompile(`^[\p{L}\p{N}_.-]{3,20}$`)

func validUsername(name string) bool { return usernameRe.MatchString(name) }

// updateProfileReq: a field left out keeps its value, so the Settings form
// can change the username alone without clearing the major and bio.
type updateProfileReq struct {
	DisplayName *string `json:"display_name"`
	Major       *string `json:"major"`
	Bio         *string `json:"bio"`
}

// UpdateProfile lets a user edit their own display name, major, and bio.
func (h *Handlers) UpdateProfile(w http.ResponseWriter, r *http.Request) {
	uid, ok := h.userID(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "not authenticated")
		return
	}
	// The name and bio are public text: not while muted.
	if !h.requireCanPost(w, r, uid) {
		return
	}
	var req updateProfileReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	cur, err := h.Store.GetUserByID(r.Context(), uid)
	if err != nil {
		writeStoreErr(w, err, "could not update profile")
		return
	}
	name, major, bio := cur.DisplayName, cur.Major, cur.Bio
	if req.DisplayName != nil {
		name = strings.TrimSpace(*req.DisplayName)
		if !validUsername(name) {
			writeJSON(w, http.StatusBadRequest, map[string]string{
				"error": "username must be 3-20 letters, digits, _ . or -", "code": "invalid_username"})
			return
		}
	}
	if req.Major != nil {
		major = strings.TrimSpace(*req.Major)
		if utf8.RuneCountInString(major) > 100 {
			writeError(w, http.StatusBadRequest, "major must be 100 characters or fewer")
			return
		}
	}
	if req.Bio != nil {
		bio = strings.TrimSpace(*req.Bio)
		if utf8.RuneCountInString(bio) > 500 {
			writeError(w, http.StatusBadRequest, "bio must be 500 characters or fewer")
			return
		}
	}
	u, err := h.Store.UpdateProfile(r.Context(), uid, name, major, bio)
	if err != nil {
		writeStoreErr(w, err, "could not update profile")
		return
	}
	writeJSON(w, http.StatusOK, toUserPublic(u))
}

func (h *Handlers) ListUserThreads(w http.ResponseWriter, r *http.Request) {
	id, err := pathInt64(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid user id")
		return
	}
	page := queryIntDefault(r, "page", 1, 1, 1<<31-1)
	pageSize := queryIntDefault(r, "page_size", 20, 1, 50)

	threads, total, err := h.Store.ListThreadsByUser(r.Context(), id, page, pageSize)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list threads")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"threads":   threads,
		"page":      page,
		"page_size": pageSize,
		"total":     total,
	})
}

func (h *Handlers) ListUserComments(w http.ResponseWriter, r *http.Request) {
	id, err := pathInt64(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid user id")
		return
	}
	page := queryIntDefault(r, "page", 1, 1, 1<<31-1)
	pageSize := queryIntDefault(r, "page_size", 20, 1, 50)

	comments, total, err := h.Store.ListCommentsByUser(r.Context(), id, page, pageSize)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list comments")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"comments":  comments,
		"page":      page,
		"page_size": pageSize,
		"total":     total,
	})
}

// SearchUsers suggests people to @mention: ?q= is the start of a word of
// their name (at least one letter). Logged-in users only.
func (h *Handlers) SearchUsers(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.userID(r); !ok {
		writeError(w, http.StatusUnauthorized, "not authenticated")
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" || utf8.RuneCountInString(q) > 40 {
		writeJSON(w, http.StatusOK, map[string]any{"users": []any{}})
		return
	}
	users, err := h.Store.SearchUsers(r.Context(), q, 6)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not search users")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": users})
}
