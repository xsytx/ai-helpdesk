import type { UiChatMessage } from "@/features/chat/api";
import { LANG_NAME, explanationRestatesSource, foldedSource } from "@/features/chat/answerLanguage";
import { CourseLinks } from "@/features/courses/components/CourseLinks";
import { MapLinks } from "@/features/locations/components/MapLinks";
import { useLocale } from "@/i18n/LocaleContext";
import { RichText } from "@/shared/ui/RichText";
import { CheckCircle2, ShieldCheck, ThumbsUp, Users, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");

function showsKnowledgeBase(msg: UiChatMessage): boolean {
  if (msg.status === "fallback") return false;
  const basis = msg.basis ?? "";
  // source_only: the stored answer shown as it is while the AI was down.
  return (basis === "retrieved" || basis === "context" || basis === "source_only") && Boolean(msg.forumAnswer);
}

function Badge({ icon, children, tone }: { icon: ReactNode; children: ReactNode; tone: "green" | "violet" | "plain" }) {
  const tones = {
    green: "bg-green-50 text-green-700",
    violet: "bg-violet-50 text-violet-700",
    plain: "bg-surface text-label",
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${tones[tone]}`}>
      {icon}
      {children}
    </span>
  );
}

/** How far a community answer can be trusted: accepted, by staff, likes. */
function TrustBadges({ msg }: { msg: UiChatMessage }) {
  const { t, plural } = useLocale();
  const likes = msg.sourceLikes ?? 0;
  if (!msg.sourceAccepted && !msg.sourceStaff && likes <= 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {msg.sourceAccepted ? (
        <Badge tone="green" icon={<CheckCircle2 className="h-3 w-3" aria-hidden />}>
          {t("chatTrustAccepted")}
        </Badge>
      ) : null}
      {msg.sourceStaff ? (
        <Badge tone="violet" icon={<ShieldCheck className="h-3 w-3" aria-hidden />}>
          {t("chatTrustStaff")}
        </Badge>
      ) : null}
      {likes > 0 ? (
        <Badge tone="plain" icon={<ThumbsUp className="h-3 w-3" aria-hidden />}>
          {plural(likes, "chatTrustLikes")}
        </Badge>
      ) : null}
    </div>
  );
}

/**
 * The inside of an assistant's bubble, by what kind of answer it is, links to
 * the courses it is about, and "Show on map" buttons when the student's
 * question asked where a room or a place is (question = the question it
 * answers; none = no map buttons).
 */
export function AssistantContent({ msg, question }: { msg: UiChatMessage & { onRetry?: () => void }; question?: string }) {
  const body = <AssistantBody msg={msg} />;
  if (msg.error) return body;
  return (
    <>
      {body}
      <CourseLinks courses={msg.courses} />
      {question ? <MapLinks text={question} /> : null}
    </>
  );
}

function AssistantBody({ msg }: { msg: UiChatMessage & { onRetry?: () => void } }) {
  const { t } = useLocale();

  if (msg.error) {
    return (
      <div className="space-y-2">
        <p className="text-error">{msg.text}</p>
        {msg.retryQuestion ? (
          <button
            type="button"
            className="text-sm font-medium text-primary underline-offset-2 hover:underline"
            onClick={() => msg.onRetry?.()}
          >
            {t("chatRetry")}
          </button>
        ) : null}
      </div>
    );
  }

  if (msg.basis === "stopped") {
    return (
      <div className="space-y-1">
        <p className="whitespace-pre-wrap">{msg.text}</p>
        <p className="text-xs italic text-label">{t("chatStoppedNote")}</p>
      </div>
    );
  }

  if (msg.basis === "faq") {
    return (
      <div className="space-y-1">
        <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-label">
          <Zap className="h-3 w-3 text-accent" aria-hidden />
          {t("chatFaqInstant")}
        </p>
        <p className="whitespace-pre-wrap">{msg.text}</p>
      </div>
    );
  }

  if (showsKnowledgeBase(msg)) {
    const fromForum = msg.sourceType === "forum";
    const discussion = fromForum && msg.sourceThreadId ? (
      <Link
        viewTransition
        // Straight to the answer it came from, which blinks (ThreadDetailPage).
        to={`/forum/${msg.sourceThreadId}${msg.sourceCommentId ? `#answer-${msg.sourceCommentId}` : ""}`}
        className="mt-1.5 inline-flex items-center gap-0.5 text-xs font-medium text-primary-light hover:underline"
      >
        {t("chatOpenDiscussion")} →
      </Link>
    ) : null;
    // The stored answer is in another language than the reply (an English
    // question found a Russian entry), or the explanation retells it: the
    // explanation is the answer, the original is folded under it.
    const folded = foldedSource(msg);
    if (folded) {
      const other = folded.lang;
      return (
        <div className="space-y-2">
          <RichText text={msg.aiExplanation!} />
          <details className="group rounded-xl bg-surface/60 px-2.5 py-1.5 text-sm">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-label hover:text-primary">
              {fromForum ? <Users className="h-3 w-3 text-accent" aria-hidden /> : null}
              {other
                ? fill(t(fromForum ? "chatCommunitySourceOther" : "chatKbSourceOther"), { lang: LANG_NAME[other] })
                : t(fromForum ? "chatCommunitySourceSame" : "chatKbSourceSame")}
              <span className="transition-transform group-open:rotate-90" aria-hidden>›</span>
            </summary>
            <div className="mt-1.5">
              {fromForum ? <RichText text={msg.forumAnswer!} /> : <p className="whitespace-pre-wrap">{msg.forumAnswer}</p>}
            </div>
          </details>
          {fromForum ? <TrustBadges msg={msg} /> : null}
          {discussion}
        </div>
      );
    }
    return (
      <div className="space-y-3">
        <div>
          <p className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-label">
            {fromForum ? <Users className="h-3 w-3 text-accent" aria-hidden /> : null}
            {t(fromForum ? "chatCommunityAnswer" : "chatKbAnswer")}
          </p>
          {fromForum ? <RichText text={msg.forumAnswer!} /> : <p className="whitespace-pre-wrap">{msg.forumAnswer}</p>}
          {fromForum ? <TrustBadges msg={msg} /> : null}
          {discussion}
        </div>
        {/* No "AI explanation" when it only repeats the answer above in other words. */}
        {msg.aiExplanation && !explanationRestatesSource(msg) ? (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-label">{t("chatAiExplanation")}</p>
            <RichText text={msg.aiExplanation} />
          </div>
        ) : null}
      </div>
    );
  }

  // RichText: an answer can quote a forum post with an @mention in it.
  return <RichText text={msg.text} />;
}
