import { getErrorStatus } from "@/shared/api/client";
import { LoadError } from "@/shared/ui/LoadError";
import { AnswerList } from "@/features/forum/components/AnswerList";
import { HiddenPostNotice } from "@/features/moderation/components/HiddenPostNotice";
import { ReplyForm } from "@/features/forum/components/ReplyForm";
import { isQuestionLiked, useAnswers, useFollowThread, useLikeQuestion, useSaveThread, useThread, useThreadSaved, useThreadSubscribed } from "@/features/forum/api";
import { LikeButton } from "@/features/forum/components/LikeButton";
import { ShareButton } from "@/features/forum/components/ShareButton";
import { useAuth } from "@/app/AuthContext";
import { Bell, BellRing, Bookmark, PenLine, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "@/shared/lib/media";
import { useModalFocus } from "@/shared/lib/modalFocus";
import { cn } from "@/shared/lib/cn";
import { DeleteConfirm, PostActionErrorText, PostMenu, usePostPermissions } from "@/features/forum/components/PostMenu";
import { TagChip, TagPicker } from "@/features/forum/components/TagInput";
import { PostEditor } from "@/features/forum/components/PostEditor";
import { EditedMark } from "@/features/forum/components/EditedMark";
import { plainText, RichText } from "@/shared/ui/RichText";
import { FORUM_TAGS } from "@/features/forum/tags";
import { ReportDialog } from "@/features/forum/components/ReportDialog";
import { PhotoEditor, PhotoGallery } from "@/features/forum/components/Photos";
import { LevelBadge } from "@/features/reputation/components/LevelBadge";
import { forumKeys, MAX_PHOTOS, uploadPhoto } from "@/features/forum/api";
import { useQueryClient } from "@tanstack/react-query";
import { postActionError, useDeleteThread, useUpdateThread, type PostActionError } from "@/features/forum/postActions";
import type { Thread } from "@/entities/forum";
import { Button } from "@/shared/ui/Button";
import { useEffect, useRef, useState } from "react";
import { flash } from "@/shared/lib/motion";
import { useLocale } from "@/i18n/LocaleContext";
import { formatRelativeTime } from "@/shared/lib/format";
import { UserAvatar } from "@/features/profile/components/UserAvatar";
import { Card } from "@/shared/ui/Card";
import { PageSkeleton, SkeletonList } from "@/shared/ui/Skeleton";
import { ArrowLeft } from "lucide-react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

export function ThreadDetailPage() {
  const wide = useMediaQuery("(min-width: 768px)");
  const { threadId = "" } = useParams();
  const { t } = useLocale();
  const threadQuery = useThread(threadId);
  const { data: thread, isLoading, isError } = threadQuery;
  usePageTitle(thread?.title ?? t("forum"));
  const answersQuery = useAnswers(threadId);
  const answers = answersQuery.data ?? [];
  // Placeholder data (the thread from the list) has no answers yet.
  const answersLoading = answersQuery.isLoading || answersQuery.isPlaceholderData;

  if (isLoading) {
    return <PageSkeleton rows={2} className="mx-auto max-w-3xl" />;
  }

  // A failed request is not a missing question: offer Retry instead.
  if (isError && !thread && getErrorStatus(threadQuery.error) !== 404) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card>
          <LoadError onRetry={() => void threadQuery.refetch()} retrying={threadQuery.isFetching} />
          <Link viewTransition to="/forum" className="mt-1 inline-block text-sm font-medium text-primary-light hover:underline">
            ← {t("backToForum")}
          </Link>
        </Card>
      </div>
    );
  }

  if (isError || !thread) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card>
          <p className="text-sm text-error">{t("threadNotFound")}</p>
          <Link viewTransition to="/forum" className="mt-3 inline-block text-sm font-medium text-primary-light">
            ← {t("backToForum")}
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link
        viewTransition
        to="/forum"
        className="tap relative inline-flex items-center gap-1 text-sm font-medium text-primary-light hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {t("backToForum")}
      </Link>

      <ThreadCardFull thread={thread} />
      <HighlightFromAddress ready={!answersLoading} />

      <Card className="max-sm:px-3">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold text-primary">
            {t("answers")} ({thread.answerCount})
          </h2>
          <p className="text-xs text-label">{t("sortedByLikes")}</p>
        </div>
        {answersLoading ? (
          <SkeletonList rows={2} className="mt-4" />
        ) : answersQuery.isError && !answersQuery.data ? (
          <LoadError onRetry={() => void answersQuery.refetch()} retrying={answersQuery.isFetching} />
        ) : (
          <div className="mt-4">
            <AnswerList
              threadId={threadId}
              answers={answers}
              threadAuthorId={thread.authorId}
              acceptedAnswerId={thread.acceptedAnswerId}
              acceptedAt={thread.acceptedAt}
            />
          </div>
        )}
      </Card>

      {/* Computers: the answer form under the answers. Phones: the composer pinned at the bottom.
          Only one is mounted, so there is one draft (two forms kept two texts and photo lists);
          keyed by question, so the next question starts from its own draft. */}
      {wide ? (
        <Card id="answer-form" className="scroll-mt-20">
          <ReplyForm key={threadId} threadId={threadId} />
        </Card>
      ) : (
        <AnswerComposer key={threadId} threadId={threadId} />
      )}
    </div>
  );
}

/**
 * Phones, as in Reddit or Threads: a "write an answer" box pinned above the
 * bottom bar (left of Barys); a tap opens the answer form in a sheet from
 * the bottom. The sheet stays mounted while closed, so an unfinished answer
 * is kept; it closes once the answer is published. It sits on the visible
 * part of the screen, above the on-screen keyboard (iOS keeps fixed things
 * under it otherwise).
 */
function AnswerComposer({ threadId }: { threadId: string }) {
  const { t } = useLocale();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [lift, setLift] = useState(0);
  const sheetRef = useRef<HTMLDivElement>(null);
  // Focus into the sheet (the text box), Tab stays inside, back to the pinned box on closing.
  useModalFocus(sheetRef, open, () => document.getElementById("reply-body-phone"));
  // The pinned box is gone while the sheet is open, so focus goes back to it by hand.
  const pinRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) wasOpen.current = true;
    else if (wasOpen.current) pinRef.current?.focus({ preventScroll: true });
  }, [open]);
  // An unfinished answer shows in the pinned box, so closing the sheet never looks like losing it.
  const [draft, setDraft] = useState("");
  const draftText = plainText(draft).replace(/\s+/g, " ").trim();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    const vv = window.visualViewport;
    const place = () => vv && setLift(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    place();
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("keydown", onKey);
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
    };
  }, [open]);
  if (!user) return null;
  // On <body>: the page area is its own layer (page transitions).
  return createPortal(
    <div>
      {!open ? (
        <button
          ref={pinRef}
          type="button"
          onClick={() => setOpen(true)}
          className={cn(
            "fixed bottom-[5.5rem] left-3 right-[4.25rem] z-40 flex h-12 items-center gap-2.5 rounded-full border bg-surface px-4 text-left text-sm shadow-lg",
            draftText ? "border-brand/60 text-primary" : "border-border text-placeholder",
          )}
        >
          <PenLine className={cn("h-4 w-4 shrink-0", draftText ? "text-brand dark:text-primary" : "text-label")} aria-hidden />
          {draftText ? (
            <span className="min-w-0 truncate">
              <span className="font-semibold text-label">{t("draftLabel")}</span> {draftText}
            </span>
          ) : (
            <span className="truncate">{t("answerPlaceholder")}</span>
          )}
        </button>
      ) : null}
      <div className={open ? "fixed inset-0 z-50" : "hidden"}>
        <div className="absolute inset-0 bg-brand/30 dark:bg-black/60" aria-hidden onClick={() => setOpen(false)} />
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="composer-title"
          style={{ bottom: lift }}
          className="absolute inset-x-0 max-h-[85vh] overflow-y-auto rounded-t-3xl bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 id="composer-title" className="text-base font-bold text-primary">{t("yourAnswer")}</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label={t("close")} className="tap relative rounded-lg p-1.5 text-label hover:bg-background-2">
              <X className="h-5 w-5" />
            </button>
          </div>
          <ReplyForm threadId={threadId} inputId="reply-body-phone" hideLabel onPosted={() => setOpen(false)} onDraft={setDraft} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The question itself: text, tags, and for its author (or an admin) edit/delete. */
function ThreadCardFull({ thread }: { thread: Thread }) {
  const { locale, t } = useLocale();
  const navigate = useNavigate();
  const { canEdit, canDelete, canReport } = usePostPermissions(thread.authorId);
  const [reporting, setReporting] = useState(false);
  const qc = useQueryClient();
  const update = useUpdateThread(thread.id);
  const remove = useDeleteThread(thread.id);
  const [mode, setMode] = useState<"view" | "edit" | "confirmDelete">("view");
  const [draft, setDraft] = useState({ title: "", body: "", tags: [] as string[] });
  const [error, setError] = useState<PostActionError>();
  const tags = thread.tags ?? [];
  const { user } = useAuth();
  const likeQuestion = useLikeQuestion(thread.id);
  const questionLiked = user ? isQuestionLiked(user.id, thread.id, thread.score) : false;

  function startEdit() {
    // Old free-typed tags can't be chosen any more: start from the listed ones.
    setDraft({ title: thread.title, body: thread.body, tags: tags.filter((x) => (FORUM_TAGS as readonly string[]).includes(x)) });
    setError(undefined);
    setMode("edit");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (draft.title.trim().length < 5 || draft.body.trim().length < 10) return;
    setError(undefined);
    try {
      await update.mutateAsync({ title: draft.title.trim(), body: draft.body.trim(), tags: draft.tags });
      setMode("view");
    } catch (err) {
      setError(postActionError(err));
    }
  }

  async function confirmDelete() {
    setError(undefined);
    try {
      await remove.mutateAsync();
      navigate("/forum", { replace: true, viewTransition: true });
    } catch (err) {
      setError(postActionError(err));
    }
  }

  return (
    <Card id="question" className="max-sm:px-4">
      {reporting ? <ReportDialog target={{ kind: "thread", id: thread.id }} onClose={() => setReporting(false)} /> : null}
      {/* Phones: the avatar on the name line and the question across the full
          width; from sm: the avatar in its own column beside it. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 sm:items-start sm:gap-x-3">
        <Link viewTransition to={`/users/${thread.authorId}`} aria-label={thread.authorName} className="tap relative shrink-0 sm:row-span-2">
          <UserAvatar userId={thread.authorId} name={thread.authorName} avatar={thread.authorAvatar} className="h-8 w-8 text-[10px] sm:h-9 sm:w-9 sm:text-xs" />
        </Link>
          <div className="flex min-w-0 items-start justify-between gap-2">
            <p className="text-xs text-label">
              <Link viewTransition to={`/users/${thread.authorId}`} className="tap relative font-medium text-primary hover:underline">
                {thread.authorName}
              </Link>{" "}
              <LevelBadge level={thread.authorLevel} points={thread.authorPoints} hideNewcomer className="mx-0.5 align-middle" />{" "}
              {/* "· 48 days ago" stays on one line on narrow phones */}
              <span className="whitespace-nowrap">· {formatRelativeTime(thread.createdAt, locale)}</span>
              <EditedMark kind="thread" id={thread.id} editedAt={thread.editedAt} canSeeHistory={canDelete} />
            </p>
            <div className="flex items-center gap-1">
              {mode === "view" ? (
                <PostMenu
                  canEdit={canEdit}
                  canDelete={canDelete}
                  canReport={canReport}
                  onEdit={startEdit}
                  onDelete={() => setMode("confirmDelete")}
                  onReport={() => setReporting(true)}
                />
              ) : null}
            </div>
          </div>
        <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2">
          <HiddenPostNotice status={thread.moderationStatus} authorId={thread.authorId} className="my-2" />
          {mode === "edit" ? (
            <form className="mt-2 space-y-3" onSubmit={save}>
              <input
                aria-label={t("threadTitle")}
                value={draft.title}
                maxLength={120}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                className="h-11 w-full rounded-xl border border-border px-3.5 text-base font-bold text-primary focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
              />
              <PostEditor
                ariaLabel={t("threadDetails")}
                value={draft.body}
                rows={5}
                onChange={(body) => setDraft((d) => ({ ...d, body }))}
              />
              <TagPicker id={`edit-tags-${thread.id}`} tags={draft.tags} onChange={(tags) => setDraft((d) => ({ ...d, tags }))} />
              <PhotoEditor
                photos={thread.attachments ?? []}
                max={MAX_PHOTOS}
                upload={(file) => uploadPhoto(thread.id, file)}
                onChanged={() => qc.invalidateQueries({ queryKey: forumKeys.thread(thread.id) })}
              />
              {draft.title.trim().length < 5 ? <p className="text-xs text-error">{t("threadTitleTooShort")}</p> : null}
              {draft.body.trim().length < 10 ? <p className="text-xs text-error">{t("threadBodyTooShort")}</p> : null}
              <PostActionErrorText error={error} />
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={update.isPending}>
                  {t("save")}
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setMode("view")}>
                  {t("cancel")}
                </Button>
              </div>
            </form>
          ) : (
            <>
              <h1 className="mt-1 text-xl font-bold text-primary">{thread.title}</h1>
              <RichText text={thread.body} className="mt-2 text-sm text-primary/90" />
              <PhotoGallery photos={thread.attachments ?? []} />
              {tags.length > 0 ? (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {tags.map((tag) => (
                    <Link key={tag} viewTransition to={`/forum?tags=${encodeURIComponent(tag)}`} className="tap relative hover:opacity-80">
                      <TagChip tag={tag} />
                    </Link>
                  ))}
                </div>
              ) : null}
              {/* Liking the question orders the forum's "Top" (the lists show the count). */}
              {thread.moderationStatus === "ok" || thread.moderationStatus === undefined ? (
                // Like, follow, save and share in one row, each with its name (the bare
                // bell and bookmark at the top weren't clear); share is an icon on phones.
                <div className="-ml-2 mt-3 flex flex-wrap items-center min-[360px]:gap-0.5 sm:gap-1">
                  <LikeButton
                    likes={thread.score}
                    active={questionLiked}
                    disabled={!user}
                    busy={likeQuestion.isPending}
                    label={questionLiked ? t("unlikeAnswer") : t("likeQuestion")}
                    onClick={() => user && likeQuestion.mutate({ userId: user.id, scoreBefore: thread.score, liked: questionLiked })}
                  />
                  <FollowButton threadId={thread.id} />
                  <SaveButton threadId={thread.id} />
                  <ShareButton path={`/forum/${thread.id}`} title={thread.title} compact />
                </div>
              ) : null}
              {mode === "confirmDelete" ? (
                <DeleteConfirm
                  messageKey="deleteThreadConfirm"
                  busy={remove.isPending}
                  onConfirm={() => void confirmDelete()}
                  onCancel={() => setMode("view")}
                />
              ) : null}
              <PostActionErrorText error={error} />
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

/**
 * Opened from a notification (/forum/12#answer-34 or #question): scroll to
 * that post once the answers are there and let it glow for a moment.
 */
function HighlightFromAddress({ ready }: { ready: boolean }) {
  const location = useLocation();
  const done = useRef("");
  useEffect(() => {
    const id = location.hash.slice(1);
    const key = `${location.key}:${id}`;
    if (!ready || !id || done.current === key) return;
    const el = document.getElementById(id);
    if (!el) return;
    done.current = key;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    flash(el);
  }, [ready, location.key, location.hash]);
  return null;
}

/** Save the question for later (Profile → Saved). */
function SaveButton({ threadId }: { threadId: string }) {
  const { t } = useLocale();
  const { user } = useAuth();
  const saved = useThreadSaved(threadId).data;
  const save = useSaveThread(threadId);
  if (!user || saved === undefined) return null;
  return (
    <button
      type="button"
      aria-pressed={saved}
      onClick={() => save.mutate(!saved)}
      title={saved ? t("unsaveThread") : t("saveThread")}
      className={cn(
        "tap relative inline-flex items-center gap-1 rounded-lg px-1 py-1 text-xs font-semibold transition-colors hover:bg-background-2 min-[360px]:px-1.5 sm:px-2",
        saved ? "text-brand dark:text-primary" : "text-label hover:text-primary",
      )}
    >
      <Bookmark className={saved ? "h-3.5 w-3.5 fill-current" : "h-3.5 w-3.5"} aria-hidden />
      <span className="whitespace-nowrap">{saved ? t("savedShort") : t("saveShort")}</span>
    </button>
  );
}

/** Follow the question: a notification for every new answer. */
function FollowButton({ threadId }: { threadId: string }) {
  const { t } = useLocale();
  const { user } = useAuth();
  const subscribed = useThreadSubscribed(threadId).data;
  const follow = useFollowThread(threadId);
  if (!user || subscribed === undefined) return null;
  return (
    <button
      type="button"
      aria-pressed={subscribed}
      onClick={() => follow.mutate(!subscribed)}
      title={subscribed ? t("unfollowThreadHint") : t("followThreadHint")}
      className={cn(
        "tap relative inline-flex items-center gap-1 rounded-lg px-1 py-1 text-xs font-semibold transition-colors hover:bg-background-2 min-[360px]:px-1.5 sm:px-2",
        subscribed ? "text-brand dark:text-primary" : "text-label hover:text-primary",
      )}
    >
      {subscribed ? <BellRing className="h-3.5 w-3.5" aria-hidden /> : <Bell className="h-3.5 w-3.5" aria-hidden />}
      <span className="whitespace-nowrap">{subscribed ? t("unfollowThread") : t("followThread")}</span>
    </button>
  );
}
