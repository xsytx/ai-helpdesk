import { plainText } from "@/shared/ui/RichText";
import type { Thread } from "@/entities/forum";
import { useLocale } from "@/i18n/LocaleContext";
import type { TranslationKey } from "@/i18n/translations";
import { formatRelativeTime } from "@/shared/lib/format";
import { highlight, snippetAround } from "@/shared/lib/highlight";
import { UserAvatar } from "@/features/profile/components/UserAvatar";
import { useAuth } from "@/app/AuthContext";
import { isQuestionLiked, useLikeQuestion } from "@/features/forum/api";
import { CheckCircle2, MessageCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { LikeButton } from "./LikeButton";
import { ShareButton } from "./ShareButton";
import { TagChip } from "./TagInput";

// Search results found outside the title and text say where.
const MATCH_LABEL: Partial<Record<NonNullable<Thread["searchMatch"]>, TranslationKey>> = {
  answer: "searchFoundInAnswers",
  tag: "searchFoundByTag",
  similar: "searchSimilar",
};

export function ThreadCard({ thread, highlightWords = [] }: { thread: Thread; highlightWords?: string[] }) {
  const { locale, plural, t } = useLocale();
  const time = formatRelativeTime(thread.createdAt, locale);
  const matchLabel = thread.searchMatch ? MATCH_LABEL[thread.searchMatch] : undefined;
  const text = plainText(thread.body);
  const body = highlightWords.length > 0 ? snippetAround(text, highlightWords) : text;
  const { user } = useAuth();
  const like = useLikeQuestion(thread.id);
  const liked = user ? isQuestionLiked(user.id, thread.id, thread.score) : false;
  const published = thread.moderationStatus === "ok" || thread.moderationStatus === undefined;

  // The whole card opens the question (the title's link covers it, ::after),
  // while like and share work right in the list, as in Threads or Reddit
  // (they sit above that layer; buttons can't be inside a link).
  // Phones: a small avatar on the name line and the post across the full
  // width; from sm: the avatar in its own column beside the post.
  return (
    <li>
      <div className="relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 rounded-xl p-2 transition-colors hover:bg-background-2/80 sm:items-start sm:gap-x-3">
        <UserAvatar
          userId={thread.authorId}
          name={thread.authorName}
          avatar={thread.authorAvatar}
          className="h-6 w-6 text-[9px] sm:row-span-2 sm:h-9 sm:w-9 sm:text-xs"
        />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm font-semibold text-primary">{thread.authorName}</span>
          <span className="whitespace-nowrap text-xs text-label">{time}</span>
          {matchLabel ? (
            <span className="rounded-full bg-background-2 px-2 py-0.5 text-[11px] font-medium text-label">{t(matchLabel)}</span>
          ) : null}
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2">
          <p className="mt-1 text-sm font-medium text-primary sm:mt-0.5">
            <Link viewTransition to={`/forum/${thread.id}`} className="after:absolute after:inset-0 after:rounded-xl after:content-['']">
              {highlight(thread.title, highlightWords)}
            </Link>
          </p>
          <p className="mt-1 line-clamp-2 text-sm text-primary/85">{highlight(body, highlightWords)}</p>
          <PhotoPreview photos={thread.previewPhotos ?? []} total={thread.photoCount ?? 0} />
          {thread.tags && thread.tags.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {thread.tags.map((tag) => (
                <TagChip key={tag} tag={tag} />
              ))}
            </div>
          ) : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-label">
            {published ? (
              <span className="relative z-[1] -ml-2">
                <LikeButton
                  likes={thread.score}
                  active={liked}
                  disabled={!user}
                  busy={like.isPending}
                  label={liked ? t("unlikeAnswer") : t("likeQuestion")}
                  onClick={() => user && like.mutate({ userId: user.id, scoreBefore: thread.score, liked })}
                />
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <MessageCircle className="h-3.5 w-3.5" />
              {plural(thread.answerCount, "replies")}
            </span>
            {thread.acceptedAnswerId ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 font-semibold text-green-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t("solved")}
              </span>
            ) : null}
            {published ? <ShareButton path={`/forum/${thread.id}`} title={thread.title} compact className="relative z-[1] ml-auto" /> : null}
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * The question's photos in the list, so you see them before opening it: one
 * photo as a wide preview, more as small squares, "+N" for the rest.
 */
function PhotoPreview({ photos, total }: { photos: string[]; total: number }) {
  const { plural } = useLocale();
  if (photos.length === 0) return null;
  const more = total - photos.length;
  return (
    <div className="mt-2 flex gap-1.5" role="img" aria-label={plural(total, "photosCount")}>
      {photos.map((src, i) => {
        const last = i === photos.length - 1;
        return (
          <div
            key={src}
            className={
              photos.length === 1
                ? "relative h-36 w-full max-w-sm overflow-hidden rounded-xl bg-background-2"
                : "relative h-20 w-20 overflow-hidden rounded-lg bg-background-2 sm:h-24 sm:w-24"
            }
          >
            <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
            {last && more > 0 ? (
              <span className="absolute inset-0 flex items-center justify-center bg-brand/55 text-sm font-bold text-white">
                +{more}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
