import { restrictionFrom, type Restriction } from "@/features/moderation/restrictions";
import { MutedNotice } from "@/features/moderation/components/Restrictions";
import { PostEditor } from "./PostEditor";
import { useAuth } from "@/app/AuthContext";
import { MAX_ANSWER_PHOTOS, uploadAnswerPhoto, useCreateAnswer, forumKeys } from "@/features/forum/api";
import { PhotoPicker } from "./Photos";
import { useQueryClient } from "@tanstack/react-query";
import { ModerationNoticeCard } from "@/features/moderation/components/ModerationNoticeCard";
import type { ModerationNotice } from "@/features/moderation/notice";
import { useLocale } from "@/i18n/LocaleContext";
import { Button } from "@/shared/ui/Button";
import { FormEvent, useEffect, useRef, useState } from "react";
import { safeSession } from "@/shared/lib/storage";
import { answerDraftKey } from "@/shared/lib/drafts";

/** Who a reply answers: it goes under answerId and starts with @authorName. */
export interface ReplyTarget {
  answerId: string;
  authorId: string;
  authorName: string;
}

/** A saved mention of the person replied to (the editor shows it as "@Name"). */
function mentionOf(target: ReplyTarget): string {
  return `@[${target.authorName.replace(/[[\]\n]/g, "").trim().slice(0, 80)}](u${target.authorId}) `;
}

/**
 * The answer form under a question, or (with replyTo) the small reply box
 * under an answer: no photos, a cancel button, closes when posted.
 */
export function ReplyForm({
  threadId,
  replyTo,
  onDone,
  inputId = "reply-body",
  onPosted,
  hideLabel = false,
  onDraft,
}: {
  /** The text in the box as it changes (the phone composer shows it while closed). */
  onDraft?: (text: string) => void;
  threadId: string;
  replyTo?: ReplyTarget;
  onDone?: () => void;
  /** The answer box's id (the phone composer has its own form). */
  inputId?: string;
  /** An answer was published (the phone composer then closes). */
  onPosted?: () => void;
  /** The composer's sheet has its own heading. */
  hideLabel?: boolean;
}) {
  const { user } = useAuth();
  const { t } = useLocale();
  const createAnswer = useCreateAnswer(threadId);
  const startText = replyTo && replyTo.authorId !== user?.id ? mentionOf(replyTo) : "";
  // An answer (not a reply) keeps its draft for this tab: phones often reload a
  // tab left in the background, and the text was lost.
  // (The page keys this form by question, so another question starts fresh.)
  const draftKey = replyTo || !user ? undefined : answerDraftKey(user.id, threadId);
  const [body, setBody] = useState(() => (draftKey && safeSession.get(draftKey)) || startText);
  useEffect(() => {
    if (!draftKey) return;
    if (body.trim()) safeSession.set(draftKey, body);
    else safeSession.remove(draftKey);
  }, [draftKey, body]);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<ModerationNotice>();
  const [restricted, setRestricted] = useState<Restriction>();
  const [photos, setPhotos] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  useEffect(() => onDraftRef.current?.(body), [body]);
  const qc = useQueryClient();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    // A reply may be short ("thanks!"), but not just the @name.
    const own = (replyTo ? body.replace(startText, "") : body).trim();
    if (own.length < (replyTo ? 2 : 5)) {
      setError(t(replyTo ? "replyTooShort" : "answerTooShort"));
      return;
    }
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await createAnswer.mutateAsync({
        authorId: user.id,
        authorName: user.name,
        body,
        parentId: replyTo?.answerId,
      });
      if (replyTo && result.kind === "published") {
        onDone?.();
        return;
      }
      // The text is saved for the moderators either way, so the box is cleared.
      setNotice(result.kind === "pending" ? result.notice : undefined);
      setBody(replyTo ? startText : "");
      // Photos go up once the answer exists (a held-back answer has none yet).
      if (result.kind === "published" && photos.length > 0) {
        setUploading(true);
        for (const photo of photos) {
          await uploadAnswerPhoto(result.answer.id, photo).catch(() => undefined);
        }
        setUploading(false);
        void qc.invalidateQueries({ queryKey: forumKeys.thread(threadId) });
      }
      setPhotos([]);
      if (result.kind === "published") onPosted?.();
    } catch (err) {
      const r = restrictionFrom(err);
      if (r) setRestricted(r);
      else setError(t("answerPostFailed"));
    }
  }

  if (replyTo) {
    return (
      <form onSubmit={handleSubmit} className="mt-2 space-y-2">
        <MutedNotice restriction={restricted} />
        <PostEditor
          ariaLabel={t("replyTo").replace("{name}", replyTo.authorName)}
          value={body}
          onChange={setBody}
          placeholder={t("replyPlaceholder")}
          rows={2}
          autoFocus
        />
        {notice ? <ModerationNoticeCard notice={notice} /> : null}
        {error ? (
          <p className="text-xs text-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={createAnswer.isPending}>
            {createAnswer.isPending ? "…" : t("replySend")}
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={onDone}>
            {notice ? t("close") : t("cancel")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <MutedNotice restriction={restricted} />
      <label htmlFor={inputId} className={hideLabel ? "sr-only" : "text-sm font-medium text-label"}>
        {t("yourAnswer")}
      </label>
      <PostEditor id={inputId} value={body} onChange={setBody} placeholder={t("answerPlaceholder")} rows={3} />
      {notice ? <ModerationNoticeCard notice={notice} /> : null}
      {error ? (
        <p className="text-xs text-error" role="alert">
          {error}
        </p>
      ) : null}
      {/* One row: photos (a small button, previews once chosen) and Send. */}
      <div className="flex items-start justify-between gap-2">
        <PhotoPicker files={photos} onChange={setPhotos} max={MAX_ANSWER_PHOTOS} compact />
        <Button type="submit" className="shrink-0" disabled={createAnswer.isPending || uploading}>
          {uploading ? t("photoUploading") : createAnswer.isPending ? "…" : t("postAnswer")}
        </Button>
      </div>
    </form>
  );
}
