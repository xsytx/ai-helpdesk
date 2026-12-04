// Command server runs the SDU Helpdesk backend: a JSON REST API plus the static
// frontend, all from a single Go binary, backed by PostgreSQL.
package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/base64"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"campus-forum/internal/events"
	"campus-forum/internal/handlers"
	"campus-forum/internal/mailer"
	"campus-forum/internal/middleware"
	"campus-forum/internal/mlclient"
	"campus-forum/internal/store"
)

func getenv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// splitCSV splits a comma-separated env value into trimmed, lowercased,
// non-empty parts.
func splitCSV(raw string) []string {
	if raw == "" {
		return nil
	}
	var out []string
	for e := range strings.SplitSeq(raw, ",") {
		if e = strings.TrimSpace(strings.ToLower(e)); e != "" {
			out = append(out, e)
		}
	}
	return out
}

// loadDotEnv reads KEY=VALUE lines from a .env file in the working
// directory, if one exists, and applies them via os.Setenv — but only for
// keys not already set in the real environment, so `ADMIN_EMAILS=x go run
// ./cmd/server` or a Docker Compose `environment:` block still wins over
// whatever .env says. Blank lines and lines starting with # are skipped;
// values may be wrapped in matching single or double quotes. This is a
// convenience for local development — export the variables yourself (or
// set them in docker-compose.yml) for anything that isn't just you
// running the binary from a terminal or an IDE's Run button.
func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return // no .env file — nothing to do, not an error
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		value = strings.TrimSpace(value)
		if len(value) >= 2 {
			if (value[0] == '"' && value[len(value)-1] == '"') || (value[0] == '\'' && value[len(value)-1] == '\'') {
				value = value[1 : len(value)-1]
			}
		}
		if key == "" {
			continue
		}
		if _, alreadySet := os.LookupEnv(key); !alreadySet {
			os.Setenv(key, value)
		}
	}
}

func loadOrGenerateSecret(path string) ([]byte, error) {
	if b, err := os.ReadFile(path); err == nil && len(b) > 0 {
		return b, nil
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return nil, err
	}
	enc := []byte(base64.StdEncoding.EncodeToString(buf))
	if err := os.WriteFile(path, enc, 0o600); err != nil {
		// Not fatal: fall back to an in-memory secret (tokens won't
		// survive a restart, but the server still works).
		log.Printf("warning: could not persist JWT secret to %s: %v", path, err)
		return enc, nil
	}
	return enc, nil
}

func main() {
	loadDotEnv(".env")

	addr := getenv("ADDR", ":8080")
	databaseURL := getenv("DATABASE_URL", "postgres://campus_forum:campus_forum@localhost:5432/campus_forum?sslmode=disable")
	secretFile := getenv("JWT_SECRET_FILE", "jwt.secret")
	uploadDir := getenv("UPLOAD_DIR", "uploads")
	baseURL := strings.TrimSuffix(getenv("BASE_URL", "http://localhost"+addr), "/")
	corsOrigin := getenv("CORS_ALLOWED_ORIGIN", "*")
	// Registration is restricted to @sdu.edu.kz by default — this is SDU's
	// own forum. Unlike getenv's other uses, "unset" and "set to empty"
	// need to mean different things here (empty is a deliberate way to
	// lift the restriction, e.g. for local testing with throwaway
	// addresses), so this reads the environment directly rather than
	// through getenv, which can't tell the two apart.
	allowedEmailDomainsRaw, allowedEmailDomainsSet := os.LookupEnv("ALLOWED_EMAIL_DOMAINS")
	if !allowedEmailDomainsSet {
		allowedEmailDomainsRaw = "sdu.edu.kz"
	}
	allowedEmailDomains := splitCSV(allowedEmailDomainsRaw)

	secret, err := loadOrGenerateSecret(secretFile)
	if err != nil {
		log.Fatalf("could not set up JWT secret: %v", err)
	}
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		log.Fatalf("could not create upload dir %s: %v", uploadDir, err)
	}

	ctx := context.Background()
	pgStore, err := store.NewPostgresStore(ctx, databaseURL)
	if err != nil {
		log.Fatalf("could not connect to postgres at %s: %v", databaseURL, err)
	}
	defer pgStore.Close()
	if err := pgStore.Migrate(ctx); err != nil {
		log.Fatalf("could not apply database schema: %v", err)
	}
	if err := pgStore.MigrateModeration(ctx); err != nil {
		log.Fatalf("could not apply moderation schema: %v", err)
	}

	// ADMIN_EMAILS (comma-separated) are promoted to the admin role on
	// every startup. There's no API for granting admin — it's bootstrapped
	// this way on purpose, since that's not something a request should
	// ever be able to grant itself.
	adminEmails := splitCSV(getenv("ADMIN_EMAILS", ""))
	if len(adminEmails) > 0 {
		if err := pgStore.PromoteAdmins(ctx, adminEmails); err != nil {
			log.Fatalf("could not promote admins: %v", err)
		}
	}
	// Admins may register from any email domain (e.g. a shared Gmail for the
	// helpdesk team); students are still limited to ALLOWED_EMAIL_DOMAINS.
	staffRoles := map[string]string{}
	for _, e := range adminEmails {
		staffRoles[e] = "admin"
	}

	mlURL := getenv("ML_SERVICE_URL", "http://127.0.0.1:8001")
	mlTimeoutSec := 180
	if v := getenv("ML_REQUEST_TIMEOUT_SECONDS", "180"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			mlTimeoutSec = n
		}
	}
	mlTimeout := time.Duration(mlTimeoutSec) * time.Second

	h := handlers.New(pgStore, secret, mailer.New(), uploadDir, baseURL, allowedEmailDomains)
	h.StaffRoles = staffRoles
	h.ML = mlclient.New(mlURL, mlTimeout)

	// AI moderation of forum posts (questions and answers). The ML service
	// (ai_ml) classifies each new post as allow / review / block; review and
	// block go to the moderators' queue instead of being published.
	h.Mod = pgStore
	h.ModCfg = handlers.DefaultModerationConfig()
	h.ModCfg.Enabled = !strings.EqualFold(getenv("MODERATION_ENABLED", "true"), "false")
	if strings.EqualFold(getenv("MODERATION_ON_ML_FAILURE", "review"), "error") {
		h.ModCfg.FailMode = "error"
	}
	if n, err := strconv.Atoi(getenv("MODERATION_TIMEOUT_SECONDS", "150")); err == nil && n > 0 {
		h.ModCfg.Timeout = time.Duration(n) * time.Second
	}
	// Finish AI checks interrupted by a restart (posts left in "checking").
	go h.ResumeModerationChecks(ctx)
	go h.ResumeReviewChecks(ctx)

	// Unpinned AI chats are deleted after CHAT_RETENTION_DAYS without a
	// message (0 keeps them forever).
	if n, err := strconv.Atoi(getenv("CHAT_RETENTION_DAYS", "30")); err == nil && n >= 0 {
		h.ChatRetentionDays = n
	}
	go h.CleanupChatConversations(ctx)
	// AI chat questions per student per day (0 = no limit; staff never limited).
	if n, err := strconv.Atoi(getenv("CHAT_DAILY_LIMIT", "30")); err == nil && n >= 0 {
		h.ChatDailyLimit = n
	}
	// The AI provider's free calls per day, shown on the admin dashboard (0 = not shown).
	if n, err := strconv.Atoi(getenv("AI_DAILY_QUOTA", "0")); err == nil && n >= 0 {
		h.AIDailyQuota = n
	}

	// Live updates: the database announces every change, and open pages hear
	// it at once (GET /api/notifications/stream): a user's notifications go
	// to that user, changes to posts, reviews, the queue... to every page.
	h.Events = events.NewHub()
	onChange := func(c store.ContentChange) { h.Events.Changed(c.Kind, c.ThreadID, c.Course, c.UserID) }
	go func() {
		for ctx.Err() == nil {
			if err := pgStore.ListenNotificationEvents(ctx, h.Events.Publish, onChange); err != nil && ctx.Err() == nil {
				log.Printf("live notifications: %v (listening again in 3s)", err)
			}
			time.Sleep(3 * time.Second)
		}
	}()

	mux := http.NewServeMux()
	// Every signed-in request also checks the account: gone, banned, or a
	// password changed after the token was issued = refused at once.
	authMw := middleware.AuthChecked(secret, h.CheckSession)
	optionalAuthMw := middleware.OptionalAuthChecked(secret, h.CheckSession)
	// Limits refill gradually (token buckets, see middleware.RateLimitBy).
	// The whole campus reaches the server from one public address, so
	// per-address limits only stop floods; the tight limits are per account:
	//   - login, registration, password reset: ~1 attempt/5s per e-mail
	//     (bursts of 5) slows down password guessing, plus a loose per-address
	//     flood guard (a room of students logging in at once stays fine);
	//   - e-mail verification: per signed-in account;
	//   - writes (posts, uploads, reports...): ~2/s per account, bursts of 20.
	authFlood := middleware.RateLimit(5, 100)
	authPerEmail := middleware.RateLimitBy(0.2, 5, middleware.ByEmail)
	authLimiter := func(next http.Handler) http.Handler { return authFlood(authPerEmail(next)) }
	accountLimiter := middleware.RateLimitBy(0.2, 5, middleware.ByUserOrIP)
	writeLimiter := middleware.RateLimitBy(2, 20, middleware.ByUserOrIP)
	chatLimiter := middleware.NewChatRateLimit()

	// --- Public API ---
	mux.Handle("POST /api/register", authLimiter(http.HandlerFunc(h.Register)))
	mux.Handle("POST /api/login", authLimiter(http.HandlerFunc(h.Login)))
	mux.Handle("POST /api/forgot-password", authLimiter(http.HandlerFunc(h.ForgotPassword)))
	mux.Handle("POST /api/reset-password/verify", authLimiter(http.HandlerFunc(h.VerifyResetCode)))
	mux.Handle("POST /api/reset-password", authLimiter(http.HandlerFunc(h.ResetPassword)))
	mux.HandleFunc("GET /api/search", h.Search)
	mux.HandleFunc("GET /api/feed", h.ListFeed)
	mux.HandleFunc("GET /api/stats", h.Stats)
	mux.HandleFunc("GET /api/faq", h.ListFAQs)
	mux.HandleFunc("GET /api/tags/trending", h.TrendingTags)
	mux.HandleFunc("GET /api/tags/{name}/threads", h.ListThreadsByTag)
	mux.Handle("GET /api/threads/{id}", optionalAuthMw(http.HandlerFunc(h.GetThread)))
	mux.HandleFunc("GET /api/threads/similar", h.SimilarThreads)
	mux.HandleFunc("GET /api/leaderboard", h.Leaderboard)
	mux.Handle("GET /api/users/search", authMw(http.HandlerFunc(h.SearchUsers)))
	mux.Handle("PUT /api/threads/{id}/save", authMw(writeLimiter(http.HandlerFunc(h.SaveThread))))
	mux.Handle("DELETE /api/threads/{id}/save", authMw(writeLimiter(http.HandlerFunc(h.UnsaveThread))))
	mux.Handle("GET /api/me/saved", authMw(http.HandlerFunc(h.ListSavedThreads)))
	mux.Handle("GET /api/admin/restrictions", authMw(http.HandlerFunc(h.ListRestrictedUsers)))
	mux.Handle("GET /api/admin/users/{id}/restriction", authMw(http.HandlerFunc(h.UserRestriction)))
	mux.Handle("POST /api/admin/users/{id}/restriction", authMw(writeLimiter(http.HandlerFunc(h.RestrictUser))))
	mux.Handle("DELETE /api/admin/users/{id}/restriction", authMw(writeLimiter(http.HandlerFunc(h.LiftRestriction))))
	mux.Handle("GET /api/threads/{id}/revisions", authMw(http.HandlerFunc(h.ThreadRevisions)))
	mux.Handle("GET /api/comments/{id}/revisions", authMw(http.HandlerFunc(h.CommentRevisions)))
	mux.HandleFunc("GET /api/users/{id}", h.GetUserProfile)
	mux.HandleFunc("GET /api/users/{id}/threads", h.ListUserThreads)
	mux.HandleFunc("GET /api/users/{id}/comments", h.ListUserComments)

	// --- Authenticated API ---
	mux.Handle("GET /api/me", authMw(http.HandlerFunc(h.Me)))
	mux.Handle("PATCH /api/me", authMw(writeLimiter(http.HandlerFunc(h.UpdateProfile))))
	mux.Handle("POST /api/me/password", authMw(accountLimiter(http.HandlerFunc(h.ChangePassword))))
	mux.Handle("GET /api/me/reputation", authMw(http.HandlerFunc(h.MyReputation)))
	mux.Handle("PUT /api/me/avatar", authMw(writeLimiter(http.HandlerFunc(h.SetAvatar))))
	mux.Handle("POST /api/me/avatar", authMw(writeLimiter(http.HandlerFunc(h.UploadAvatar))))
	// Rate-limited like the other auth endpoints: verifying is "type in a
	// secret" (a brute-forceable 6-digit code) and resending emails, so
	// both need the same per-IP throttle as login/register.
	mux.Handle("POST /api/verify-email", authMw(accountLimiter(http.HandlerFunc(h.VerifyEmail))))
	mux.Handle("POST /api/resend-verification", authMw(accountLimiter(http.HandlerFunc(h.ResendVerification))))
	mux.Handle("POST /api/threads", authMw(writeLimiter(http.HandlerFunc(h.CreateThread))))
	mux.Handle("PATCH /api/threads/{id}", authMw(writeLimiter(http.HandlerFunc(h.UpdateThread))))
	mux.Handle("DELETE /api/threads/{id}", authMw(writeLimiter(http.HandlerFunc(h.DeleteThread))))
	mux.Handle("POST /api/threads/{id}/attachments", authMw(writeLimiter(http.HandlerFunc(h.UploadAttachment))))
	mux.Handle("DELETE /api/attachments/{id}", authMw(writeLimiter(http.HandlerFunc(h.DeleteAttachment))))
	mux.Handle("POST /api/comments/{id}/attachments", authMw(writeLimiter(http.HandlerFunc(h.UploadAnswerAttachment))))
	mux.Handle("POST /api/threads/{id}/subscribe", authMw(writeLimiter(http.HandlerFunc(h.SubscribeThread))))
	mux.Handle("DELETE /api/threads/{id}/subscribe", authMw(writeLimiter(http.HandlerFunc(h.UnsubscribeThread))))
	mux.Handle("POST /api/threads/{id}/comments", authMw(writeLimiter(http.HandlerFunc(h.CreateComment))))
	mux.Handle("PATCH /api/comments/{id}", authMw(writeLimiter(http.HandlerFunc(h.UpdateComment))))
	mux.Handle("DELETE /api/comments/{id}", authMw(writeLimiter(http.HandlerFunc(h.DeleteComment))))
	mux.Handle("POST /api/threads/{id}/vote", authMw(writeLimiter(http.HandlerFunc(h.VoteThread))))
	mux.Handle("POST /api/comments/{id}/vote", authMw(writeLimiter(http.HandlerFunc(h.VoteComment))))
	mux.Handle("GET /api/notifications", authMw(http.HandlerFunc(h.ListNotifications)))
	mux.Handle("GET /api/notifications/unread-count", authMw(http.HandlerFunc(h.UnreadNotificationCount)))
	mux.Handle("GET /api/notifications/stream", authMw(http.HandlerFunc(h.NotificationStream)))
	mux.Handle("POST /api/notifications/read-all", authMw(http.HandlerFunc(h.MarkAllNotificationsRead)))
	mux.Handle("POST /api/notifications/{id}/read", authMw(http.HandlerFunc(h.MarkNotificationRead)))
	mux.Handle("POST /api/threads/{id}/report", authMw(writeLimiter(http.HandlerFunc(h.ReportThread))))
	mux.Handle("POST /api/comments/{id}/report", authMw(writeLimiter(http.HandlerFunc(h.ReportComment))))
	mux.Handle("POST /api/threads/{id}/accept", authMw(writeLimiter(http.HandlerFunc(h.AcceptAnswer))))

	mux.Handle("GET /api/chat/status", authMw(http.HandlerFunc(h.ChatStatus)))
	mux.Handle("GET /api/chat/conversations", authMw(http.HandlerFunc(h.ListChatConversations)))
	mux.Handle("GET /api/chat/conversations/{id}/messages", authMw(http.HandlerFunc(h.GetChatConversationMessages)))
	mux.Handle("PATCH /api/chat/conversations/{id}", authMw(writeLimiter(http.HandlerFunc(h.UpdateChatConversation))))
	mux.Handle("DELETE /api/chat/conversations/{id}", authMw(writeLimiter(http.HandlerFunc(h.DeleteChatConversation))))
	mux.Handle("POST /api/chat/conversations/{id}/share", authMw(writeLimiter(http.HandlerFunc(h.ShareChatConversation))))
	mux.Handle("DELETE /api/chat/conversations/{id}/share", authMw(writeLimiter(http.HandlerFunc(h.UnshareChatConversation))))
	mux.HandleFunc("GET /api/shared-chats/{token}", h.GetSharedChat)
	// Link-preview cards for Telegram/WhatsApp/... (nginx sends their bots here).
	mux.HandleFunc("GET /api/preview/{path...}", h.LinkPreview)
	mux.Handle("POST /api/chat/ask", authMw(chatLimiter.Wrap(http.HandlerFunc(h.ChatAsk))))
	// The same, streamed: the answer appears while the model writes it.
	mux.Handle("POST /api/chat/ask/stream", authMw(chatLimiter.Wrap(http.HandlerFunc(h.ChatAskStream))))
	// FAQ buttons answer from the database at once, without the model.
	mux.Handle("POST /api/chat/faq", authMw(writeLimiter(http.HandlerFunc(h.ChatFAQ))))
	mux.Handle("PUT /api/chat/messages/{id}/rating", authMw(writeLimiter(http.HandlerFunc(h.RateChatMessage))))

	// --- Moderator/admin API (role checked inside each handler) ---
	mux.Handle("POST /api/threads/{id}/lock", authMw(http.HandlerFunc(h.LockThread)))
	mux.Handle("POST /api/users/{id}/ban", authMw(http.HandlerFunc(h.BanUser)))
	mux.Handle("GET /api/reports", authMw(http.HandlerFunc(h.ListReports)))
	mux.Handle("POST /api/location-reports", authMw(writeLimiter(http.HandlerFunc(h.CreateLocationReport))))
	mux.Handle("GET /api/admin/location-reports", authMw(http.HandlerFunc(h.ListLocationReports)))
	mux.Handle("PATCH /api/admin/location-reports/{id}", authMw(http.HandlerFunc(h.SetLocationReportStatus)))
	mux.Handle("GET /api/map/points", authMw(http.HandlerFunc(h.ListMapPoints)))
	// Courses (Sprint 6): catalogue for everyone signed in; imports and descriptions for staff.
	mux.Handle("GET /api/programs", authMw(http.HandlerFunc(h.ListPrograms)))
	mux.Handle("GET /api/curriculum", authMw(http.HandlerFunc(h.GetCurriculum)))
	mux.Handle("GET /api/courses", authMw(http.HandlerFunc(h.SearchCourses)))
	mux.Handle("GET /api/courses/{code}", authMw(http.HandlerFunc(h.GetCourse)))
	mux.Handle("GET /api/courses/{code}/reviews", authMw(http.HandlerFunc(h.ListCourseReviews)))
	mux.Handle("GET /api/courses/{code}/reviews/ai-summary", authMw(http.HandlerFunc(h.ReviewAISummary)))
	mux.Handle("GET /api/me/reviews", authMw(http.HandlerFunc(h.ListMyReviews)))
	mux.Handle("PUT /api/courses/{code}/review", authMw(writeLimiter(http.HandlerFunc(h.SaveCourseReview))))
	mux.Handle("DELETE /api/courses/{code}/review", authMw(writeLimiter(http.HandlerFunc(h.DeleteCourseReview))))
	mux.Handle("PUT /api/reviews/{id}/helpful", authMw(writeLimiter(http.HandlerFunc(h.SetReviewHelpful))))
	mux.Handle("POST /api/reviews/{id}/report", authMw(writeLimiter(http.HandlerFunc(h.ReportReview))))
	mux.Handle("GET /api/admin/reviews", authMw(http.HandlerFunc(h.ListReviewsForAdmin)))
	mux.Handle("POST /api/admin/reviews/{id}/{action}", authMw(writeLimiter(http.HandlerFunc(h.DecideReview))))
	mux.Handle("GET /api/me/program", authMw(http.HandlerFunc(h.GetMyProgram)))
	mux.Handle("PUT /api/me/program", authMw(writeLimiter(http.HandlerFunc(h.SetMyProgram))))
	mux.Handle("POST /api/admin/curricula/preview", authMw(http.HandlerFunc(h.PreviewCurriculum)))
	mux.Handle("POST /api/admin/curricula", authMw(writeLimiter(http.HandlerFunc(h.ImportCurriculum))))
	mux.Handle("GET /api/admin/curricula", authMw(http.HandlerFunc(h.ListCurricula)))
	mux.Handle("DELETE /api/admin/curricula/{id}", authMw(writeLimiter(http.HandlerFunc(h.DeleteCurriculum))))
	mux.Handle("PUT /api/admin/courses/{code}", authMw(writeLimiter(http.HandlerFunc(h.UpdateCourse))))
	mux.Handle("GET /api/admin/courses/missing-descriptions", authMw(http.HandlerFunc(h.CoursesMissingDescriptions)))
	mux.Handle("GET /api/map/photos", authMw(http.HandlerFunc(h.ListLocationPhotos)))
	mux.Handle("POST /api/location-reports/{id}/photo", authMw(writeLimiter(http.HandlerFunc(h.UploadReportPhoto))))
	mux.Handle("POST /api/location-photos", authMw(writeLimiter(http.HandlerFunc(h.SuggestLocationPhoto))))
	mux.Handle("GET /api/admin/map/photos/suggestions", authMw(http.HandlerFunc(h.ListPhotoSuggestions)))
	mux.Handle("POST /api/admin/map/photos", authMw(writeLimiter(http.HandlerFunc(h.UploadLocationPhoto))))
	mux.Handle("PUT /api/admin/map/photos/order", authMw(writeLimiter(http.HandlerFunc(h.ReorderLocationPhotos))))
	mux.Handle("PATCH /api/admin/map/photos/{id}", authMw(writeLimiter(http.HandlerFunc(h.UpdateLocationPhoto))))
	mux.Handle("DELETE /api/admin/map/photos/{id}", authMw(writeLimiter(http.HandlerFunc(h.DeleteLocationPhoto))))
	mux.Handle("POST /api/admin/map/photos/{id}/approve", authMw(writeLimiter(http.HandlerFunc(h.ApproveLocationPhoto))))
	mux.Handle("POST /api/admin/map/points", authMw(writeLimiter(http.HandlerFunc(h.CreateMapPoint))))
	mux.Handle("PUT /api/admin/map/points/{id}", authMw(writeLimiter(http.HandlerFunc(h.UpdateMapPoint))))
	mux.Handle("DELETE /api/admin/map/points/{id}", authMw(writeLimiter(http.HandlerFunc(h.DeleteMapPoint))))
	mux.Handle("GET /api/admin/map/changes", authMw(http.HandlerFunc(h.ListMapPointChanges)))
	mux.Handle("POST /api/reports/{id}/resolve", authMw(http.HandlerFunc(h.ResolveReport)))
	mux.Handle("GET /api/moderation/queue", authMw(http.HandlerFunc(h.ListModerationQueue)))
	mux.Handle("POST /api/moderation/queue/{id}/approve", authMw(http.HandlerFunc(h.ApproveModeration)))
	mux.Handle("POST /api/moderation/queue/{id}/reject", authMw(http.HandlerFunc(h.RejectModeration)))
	mux.Handle("POST /api/faq", authMw(http.HandlerFunc(h.CreateFAQ)))
	mux.Handle("PATCH /api/faq/{id}", authMw(http.HandlerFunc(h.UpdateFAQ)))
	mux.Handle("DELETE /api/faq/{id}", authMw(http.HandlerFunc(h.DeleteFAQ)))
	mux.Handle("POST /api/faq/reorder", authMw(http.HandlerFunc(h.ReorderFAQs)))
	mux.Handle("GET /api/admin/chat-insights", authMw(http.HandlerFunc(h.ChatInsights)))
	mux.Handle("GET /api/admin/dashboard", authMw(http.HandlerFunc(h.AdminDashboard)))

	// --- Uploaded attachments --- (the website itself is the React app,
	// served separately by nginx; see the repository root)
	// Uploaded photos by exact name only: no directory listings (they would
	// list the photos of every question, also hidden ones).
	mux.Handle("/uploads/", http.StripPrefix("/uploads/", http.FileServer(noDirListing{http.Dir(uploadDir)})))

	var rootHandler http.Handler = mux
	rootHandler = middleware.CORS(corsOrigin)(rootHandler)

	// Chat/ask can take up to ML_REQUEST_TIMEOUT_SECONDS; keep a small buffer.
	writeTimeout := mlTimeout + 15*time.Second
	if writeTimeout < 30*time.Second {
		writeTimeout = 30 * time.Second
	}

	srv := &http.Server{
		Addr:         addr,
		Handler:      rootHandler,
		ReadTimeout:  30 * time.Second,
		WriteTimeout: writeTimeout,
		IdleTimeout:  60 * time.Second,
	}

	log.Printf("sdu helpdesk listening on %s (uploads: %s)", addr, uploadDir)
	if err := srv.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}

// noDirListing serves files but answers 404 for directories.
type noDirListing struct{ fs http.FileSystem }

func (n noDirListing) Open(name string) (http.File, error) {
	f, err := n.fs.Open(name)
	if err != nil {
		return nil, err
	}
	if st, err := f.Stat(); err == nil && st.IsDir() {
		f.Close()
		return nil, os.ErrNotExist
	}
	return f, nil
}
