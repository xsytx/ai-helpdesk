package handlers

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
	"time"

	"campus-forum/internal/auth"
	appmw "campus-forum/internal/middleware"
	"campus-forum/internal/models"
	"campus-forum/internal/store"
)

// dummyHash / dummySalt: a password hash nobody's password matches, checked
// for unknown e-mails at login (see Login).
var dummyHash, dummySalt = func() (string, string) {
	h, s, err := auth.HashPassword("no account has this password")
	if err != nil {
		panic(err)
	}
	return h, s
}()

type registerReq struct {
	Email       string `json:"email"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
}

type authResp struct {
	Token string     `json:"token"`
	User  userPublic `json:"user"`
	// DevVerificationCode is only ever set by Register, and only when no
	// SMTP is configured (see sendVerificationEmail) — a local-dev
	// convenience so there's somewhere to read the code from besides the
	// server's stdout. Login never sets it.
	DevVerificationCode string `json:"dev_verification_code,omitempty"`
}

type userPublic struct {
	ID            int64  `json:"id"`
	Email         string `json:"email"`
	DisplayName   string `json:"display_name"`
	Role          string `json:"role"`
	Major         string `json:"major"`
	Bio           string `json:"bio"`
	EmailVerified bool   `json:"email_verified"`
	Avatar        string `json:"avatar"`
	// A mute in force: can't post until MuteUntil (nil = no end), and why.
	Muted      bool       `json:"muted,omitempty"`
	MuteUntil  *time.Time `json:"mute_until,omitempty"`
	MuteReason string     `json:"mute_reason,omitempty"`
}

func toUserPublic(u models.User) userPublic {
	out := userPublic{
		ID: u.ID, Email: u.Email, DisplayName: u.DisplayName, Role: u.Role,
		Major: u.Major, Bio: u.Bio, EmailVerified: u.EmailVerifiedAt != nil, Avatar: u.Avatar,
	}
	if u.Muted(time.Now()) {
		out.Muted, out.MuteUntil, out.MuteReason = true, u.MuteUntil, u.MuteReason
	}
	return out
}

// randomVerificationCode returns a cryptographically random 6-digit code
// as a zero-padded string (e.g. "042917") — short enough to read out of
// an email and type back in. Used for both email verification and
// password resets.
func randomVerificationCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// sendVerificationEmail issues a fresh verification code (replacing any
// still-pending one) and emails it — or, with no SMTP configured, logs
// it (see internal/mailer). Best-effort: a failure here doesn't fail the
// caller's request, and just returns an empty devCode. The code expires
// quickly (unlike a link token, a 6-digit code is guessable, so it
// doesn't get a whole day to be brute forced) and the verify endpoint is
// rate-limited on top of that.
//
// devCode echoes the code back to the caller only when h.Mailer is the
// no-SMTP-configured stub — so Register/ResendVerification can hand it
// straight back in their response for local development, where there's
// otherwise no way to read a "sent" code except the server's stdout.
// With real SMTP configured this is always "": the code only ever
// reaches the actual inbox.
func (h *Handlers) sendVerificationEmail(ctx context.Context, userID int64, email string) (devCode string) {
	code, err := randomVerificationCode()
	if err != nil {
		return ""
	}
	if err := h.Store.CreateEmailVerification(ctx, userID, code, time.Now().Add(15*time.Minute)); err != nil {
		return ""
	}
	h.sendEmail(email, "Your SDU Helpdesk verification code",
		fmt.Sprintf("Welcome to SDU Helpdesk! Your verification code is:\n\n%s\n\nEnter it on the site to verify your email. This code expires in 15 minutes.", code))
	if h.devMail() {
		return code
	}
	return ""
}

// devMail: no mail server AND the site runs on this computer (BASE_URL is
// localhost / 127.0.0.1). Only then are codes handed back in responses and
// emails printed to the log. A reachable server that forgot SMTP_HOST must
// never do that: anyone could ask for a reset code and read it.
func (h *Handlers) devMail() bool {
	if !h.Mailer.IsStub() {
		return false
	}
	u, err := url.Parse(h.BaseURL)
	if err != nil {
		return false
	}
	switch u.Hostname() {
	case "localhost", "127.0.0.1", "::1":
		return true
	}
	return false
}

// sendEmail delivers an email in the background: through a real mail
// server it takes seconds (or fails), and nobody should wait on a page for
// it — the code is already saved, so it works as soon as the email arrives.
// Sending in the background also makes "forgot password" answer equally
// fast for registered and unknown addresses. Failures are logged. The dev
// stub (no SMTP) is instant and stays in line, so its log and the code it
// hands back stay in order.
func (h *Handlers) sendEmail(to, subject, body string) {
	if h.Mailer.IsStub() {
		if !h.devMail() {
			// Not on this computer: the stub would print the code to the log.
			log.Printf("email %q to %s NOT sent: no SMTP_HOST configured", subject, maskEmail(to))
			return
		}
		_ = h.Mailer.Send(to, subject, body)
		return
	}
	go func() {
		started := time.Now()
		if err := h.Mailer.Send(to, subject, body); err != nil {
			log.Printf("email %q to %s failed after %s: %v", subject, maskEmail(to), time.Since(started).Round(time.Millisecond), err)
			return
		}
		log.Printf("email %q to %s sent in %s", subject, maskEmail(to), time.Since(started).Round(time.Millisecond))
	}()
}

// maskEmail keeps logs useful without full addresses: "a***@sdu.edu.kz".
func maskEmail(email string) string {
	at := strings.LastIndex(email, "@")
	if at < 1 {
		return "***"
	}
	return email[:1] + "***" + email[at:]
}

// isAllowedEmailDomain checks email against h.AllowedEmailDomains
// (case-insensitive); an empty list allows every domain.
func (h *Handlers) isAllowedEmailDomain(email string) bool {
	if len(h.AllowedEmailDomains) == 0 {
		return true
	}
	at := strings.LastIndex(email, "@")
	if at < 0 {
		return false
	}
	domain := strings.ToLower(email[at+1:])
	for _, d := range h.AllowedEmailDomains {
		if domain == d {
			return true
		}
	}
	return false
}

func (h *Handlers) Register(w http.ResponseWriter, r *http.Request) {
	var req registerReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	req.DisplayName = strings.TrimSpace(req.DisplayName)

	if _, err := mail.ParseAddress(req.Email); err != nil {
		writeError(w, http.StatusBadRequest, "invalid email address")
		return
	}
	staffRole := h.StaffRoles[req.Email]
	if staffRole == "" && !h.isAllowedEmailDomain(req.Email) {
		if len(h.AllowedEmailDomains) == 1 {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("email must end with @%s", h.AllowedEmailDomains[0]))
		} else {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("email must be one of: %s", strings.Join(h.AllowedEmailDomains, ", ")))
		}
		return
	}
	if len(req.Password) < 8 {
		writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	if req.DisplayName == "" {
		writeError(w, http.StatusBadRequest, "display_name is required")
		return
	}
	if !validUsername(req.DisplayName) {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": "username must be 3-20 letters, digits, _ . or -", "code": "invalid_username"})
		return
	}

	hash, salt, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not hash password")
		return
	}

	u, err := h.Store.CreateUser(r.Context(), req.Email, req.DisplayName, hash, salt)
	if err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeError(w, http.StatusConflict, "an account with that email already exists")
			return
		}
		if errors.Is(err, store.ErrUsernameTaken) {
			writeError(w, http.StatusConflict, "that display name is already taken")
			return
		}
		writeError(w, http.StatusInternalServerError, "could not create account")
		return
	}
	// A staff address gets its role in VerifyEmail, once the code from its
	// inbox proves the account belongs to that address's owner.
	devCode := h.sendVerificationEmail(r.Context(), u.ID, u.Email)

	token, err := auth.IssueToken(h.JWTSecret, u.ID, u.Email, 7*24*time.Hour)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not issue token")
		return
	}
	writeJSON(w, http.StatusCreated, authResp{Token: token, User: toUserPublic(u), DevVerificationCode: devCode})
}

type loginReq struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (h *Handlers) Login(w http.ResponseWriter, r *http.Request) {
	var req loginReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))

	u, err := h.Store.GetUserByEmail(r.Context(), req.Email)
	if err != nil {
		// Hash anyway, so an unknown e-mail answers as slowly as a wrong
		// password and timing doesn't tell which addresses have accounts.
		_, _ = auth.VerifyPassword(req.Password, dummyHash, dummySalt)
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}
	ok, err := auth.VerifyPassword(req.Password, u.PasswordHash, u.Salt)
	if err != nil || !ok {
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}
	if u.Banned(time.Now()) {
		writeBanned(w, u)
		return
	}
	token, err := auth.IssueToken(h.JWTSecret, u.ID, u.Email, 7*24*time.Hour)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not issue token")
		return
	}
	writeJSON(w, http.StatusOK, authResp{Token: token, User: toUserPublic(u)})
}

func (h *Handlers) Me(w http.ResponseWriter, r *http.Request) {
	uid, ok := h.userID(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "not authenticated")
		return
	}
	u, err := h.Store.GetUserByID(r.Context(), uid)
	if err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if u.Banned(time.Now()) {
		writeBanned(w, u)
		return
	}
	writeJSON(w, http.StatusOK, toUserPublic(u))
}

// --- Email verification ---

type verifyEmailReq struct {
	Code string `json:"code"`
}

// VerifyEmail checks the code the user typed in against their own
// pending code — authenticated, since a short numeric code (unlike a
// long random link token) isn't unique enough to identify the user on
// its own.
func (h *Handlers) VerifyEmail(w http.ResponseWriter, r *http.Request) {
	uid, ok := h.userID(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "not authenticated")
		return
	}
	var req verifyEmailReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	code := strings.TrimSpace(req.Code)
	if code == "" {
		writeError(w, http.StatusBadRequest, "code is required")
		return
	}
	if err := h.Store.VerifyEmailCode(r.Context(), uid, code); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusBadRequest, "invalid or expired code")
			return
		}
		writeError(w, http.StatusInternalServerError, "could not verify email")
		return
	}
	// ADMIN_EMAILS: the address is proven now, so its staff role applies.
	if u, err := h.Store.GetUserByID(r.Context(), uid); err == nil {
		if role := h.StaffRoles[u.Email]; role != "" && u.Role != role && u.Role != "admin" {
			if err := h.Store.SetStaffRole(r.Context(), uid, role); err != nil {
				log.Printf("could not give %s the %s role: %v", maskEmail(u.Email), role, err)
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "verified"})
}

func (h *Handlers) ResendVerification(w http.ResponseWriter, r *http.Request) {
	uid, ok := h.userID(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "not authenticated")
		return
	}
	u, err := h.Store.GetUserByID(r.Context(), uid)
	if err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if u.EmailVerifiedAt != nil {
		writeError(w, http.StatusConflict, "email is already verified")
		return
	}
	devCode := h.sendVerificationEmail(r.Context(), u.ID, u.Email)
	resp := map[string]string{"status": "sent"}
	if devCode != "" {
		resp["dev_verification_code"] = devCode
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- Password reset ---

type forgotPasswordReq struct {
	Email string `json:"email"`
}

// ForgotPassword emails a 6-digit reset code. It always responds the same
// way regardless of whether the email is registered, so a request can't be
// used to enumerate accounts — except that with no SMTP configured (local
// dev only) it also returns dev_reset_code for a registered email, the same
// convenience Register offers, since the code is otherwise only in the log.
func (h *Handlers) ForgotPassword(w http.ResponseWriter, r *http.Request) {
	var req forgotPasswordReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	email := strings.TrimSpace(strings.ToLower(req.Email))
	resp := map[string]string{"status": "if that email is registered, a reset code was sent"}
	if u, err := h.Store.GetUserByEmail(r.Context(), email); err == nil {
		code, cerr := randomVerificationCode()
		if cerr == nil {
			if err := h.Store.CreatePasswordReset(r.Context(), u.ID, code, time.Now().Add(15*time.Minute)); err == nil {
				h.sendEmail(email, "Your SDU Helpdesk password reset code",
					fmt.Sprintf("Your password reset code is:\n\n%s\n\nEnter it on the site to set a new password. This code expires in 15 minutes.\n\nIf you didn't ask to reset your password, you can ignore this email.", code))
				if h.devMail() {
					resp["dev_reset_code"] = code
				}
			}
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

type verifyResetCodeReq struct {
	Email string `json:"email"`
	Code  string `json:"code"`
}

// VerifyResetCode checks a reset code without using it up, so the frontend
// can confirm the code before asking for the new password. Wrong guesses
// count toward the code's attempt limit.
func (h *Handlers) VerifyResetCode(w http.ResponseWriter, r *http.Request) {
	var req verifyResetCodeReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	email := strings.TrimSpace(strings.ToLower(req.Email))
	code := strings.TrimSpace(req.Code)
	if email == "" || code == "" {
		writeError(w, http.StatusBadRequest, "email and code are required")
		return
	}
	if err := h.Store.CheckPasswordResetCode(r.Context(), email, code); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusBadRequest, "invalid or expired code")
			return
		}
		writeError(w, http.StatusInternalServerError, "could not check code")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// --- Change password (logged-in user, not the forgot-password flow) ---

type changePasswordReq struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

func (h *Handlers) ChangePassword(w http.ResponseWriter, r *http.Request) {
	uid, ok := h.userID(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "not authenticated")
		return
	}
	var req changePasswordReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if len(req.NewPassword) < 8 {
		writeError(w, http.StatusBadRequest, "new password must be at least 8 characters")
		return
	}
	u, err := h.Store.GetUserByID(r.Context(), uid)
	if err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	ok, err = auth.VerifyPassword(req.CurrentPassword, u.PasswordHash, u.Salt)
	if err != nil || !ok {
		writeError(w, http.StatusUnauthorized, "current password is incorrect")
		return
	}
	hash, salt, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not hash password")
		return
	}
	if err := h.Store.ChangePassword(r.Context(), uid, hash, salt); err != nil {
		writeStoreErr(w, err, "could not change password")
		return
	}
	// Every older session (other devices, a stolen token) is logged out by
	// the change; this one carries on with a fresh token.
	token, err := auth.IssueToken(h.JWTSecret, u.ID, u.Email, 7*24*time.Hour)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not issue token")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "password changed", "token": token})
}

type resetPasswordReq struct {
	Email       string `json:"email"`
	Code        string `json:"code"`
	NewPassword string `json:"new_password"`
}

func (h *Handlers) ResetPassword(w http.ResponseWriter, r *http.Request) {
	var req resetPasswordReq
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	email := strings.TrimSpace(strings.ToLower(req.Email))
	code := strings.TrimSpace(req.Code)
	if email == "" || code == "" {
		writeError(w, http.StatusBadRequest, "email and code are required")
		return
	}
	if len(req.NewPassword) < 8 {
		writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	hash, salt, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not hash password")
		return
	}
	if err := h.Store.ResetPassword(r.Context(), email, code, hash, salt); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusBadRequest, "invalid or expired code")
			return
		}
		writeError(w, http.StatusInternalServerError, "could not reset password")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "password reset"})
}

// CheckSession is the middleware's per-request account check (see
// middleware.AuthChecked): a deleted account or a token issued before the
// last password change is logged out (401, code "session_ended"); a banned
// account gets the same 403 as /api/me, so no part of the site keeps working
// for it with a token it got before the ban.
func (h *Handlers) CheckSession(ctx context.Context, c *auth.Claims) error {
	u, err := h.Store.GetUserByID(ctx, c.UserID)
	if errors.Is(err, store.ErrNotFound) {
		return &appmw.Rejection{Status: http.StatusUnauthorized, Body: map[string]string{"error": "invalid or expired token", "code": "session_ended"}}
	}
	if err != nil {
		return err
	}
	if u.PasswordChangedAt != nil && c.Iat < u.PasswordChangedAt.Unix() {
		return &appmw.Rejection{Status: http.StatusUnauthorized, Body: map[string]string{"error": "the password was changed: please log in again", "code": "session_ended"}}
	}
	if u.Banned(time.Now()) {
		return &appmw.Rejection{Status: http.StatusForbidden, Body: map[string]any{
			"error": "your account has been suspended", "code": "banned", "until": u.BanUntil, "reason": u.BanReason,
		}}
	}
	return nil
}
