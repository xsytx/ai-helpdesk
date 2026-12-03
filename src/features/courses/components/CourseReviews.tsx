// Course reviews on a course's card (stories 17-18): the averages, the
// student's own review (write, edit, delete; its moderation status), and the
// others' reviews without names, newest or most helpful first, with
// "helpful" and "report". Staff also see who wrote each review.
import { restrictionFrom, restrictionText } from "@/features/moderation/restrictions";
import { useLocale } from "@/i18n/LocaleContext";
import type { TranslationKey } from "@/i18n/translations";
import { getErrorData, getErrorStatus } from "@/shared/api/client";
import { cn } from "@/shared/lib/cn";
import { formatRelativeTime } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";
import { Card } from "@/shared/ui/Card";
import { Mascot } from "@/shared/ui/Mascot";
import { ChevronDown, CircleAlert, Clock, EyeOff, Flag, PenLine, RotateCw, Sparkles, ThumbsDown, ThumbsUp, Trash2, TriangleAlert } from "lucide-react";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  useCourseReviews, useDeleteReview, useReportReview, useReviewAISummary, useReviewHelpful, useSaveReview,
  type CourseReview, type ReviewAISummary, type ReviewInput, type ReviewSummary, type ReviewTerm,
} from "../api";
import { ReviewHexagon, ScoreList, type ReviewScores } from "./ReviewHexagon";

const TERM_KEY: Record<ReviewTerm, TranslationKey> = { fall: "reviewsTermFall", spring: "reviewsTermSpring", summer: "reviewsTermSummer" };
/** The six scores of a review (about the course, not its instructor); the hexagon shows them. */
const SCORES: { key: keyof ReviewScores; label: TranslationKey; low: TranslationKey; high: TranslationKey }[] = [
  { key: "usefulness", label: "reviewsUsefulness", low: "reviewsLow", high: "reviewsHigh" },
  { key: "interest", label: "reviewsInterest", low: "reviewsBoring", high: "reviewsInterestingEnd" },
  { key: "practical", label: "reviewsPractical", low: "reviewsTheoryEnd", high: "reviewsPracticeEnd" },
  { key: "beginner", label: "reviewsBeginner", low: "reviewsNeedsBase", high: "reviewsFromZero" },
  { key: "difficulty", label: "reviewsDifficulty", low: "reviewsEasy", high: "reviewsHard" },
  { key: "workload", label: "reviewsWorkload", low: "reviewsLight", high: "reviewsHeavy" },
];

export function CourseReviews({ code }: { code: string }) {
  const { t, plural } = useLocale();
  const [sort, setSort] = useState<"new" | "helpful">("new");
  const { data, isPending, isError } = useCourseReviews(code, sort);
  const [editing, setEditing] = useState(false);
  const mine = data?.reviews.find((r) => r.mine);
  const others = data?.reviews.filter((r) => !r.mine) ?? [];

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-label">
          {t("reviewsTitle")}
          {data && data.summary.count > 0 ? ` · ${plural(data.summary.count, "reviewsCount")}` : ""}
        </h2>
        {data && others.length > 1 ? (
          <div className="inline-flex rounded-xl border border-border bg-surface p-0.5 text-xs font-semibold" role="group">
            {(["new", "helpful"] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={sort === s}
                onClick={() => setSort(s)}
                className={cn("tap relative rounded-lg px-2.5 py-1", sort === s ? "bg-brand text-white" : "text-label hover:text-primary")}
              >
                {t(s === "new" ? "reviewsSortNew" : "reviewsSortHelpful")}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {isPending ? <div className="h-24 animate-pulse rounded-2xl bg-background-2" /> : null}
      {isError ? <p className="text-sm text-error">{t("coursesLoadFailed")}</p> : null}
      {data && data.summary.count > 0 ? <Summary summary={data.summary} /> : null}
      {data && data.summary.count > 0 ? <AISummary code={code} reviewCount={data.summary.count} /> : null}

      {data ? (
        editing || !mine ? (
          editing ? (
            <ReviewForm code={code} initial={mine} onDone={() => setEditing(false)} />
          ) : (
            <Button size="sm" onClick={() => setEditing(true)}>
              <PenLine className="h-4 w-4" />
              {t("reviewsWrite")}
            </Button>
          )
        ) : (
          <ReviewItem review={mine} code={code} onEdit={() => setEditing(true)} />
        )
      ) : null}

      {data && data.reviews.length === 0 && !editing ? (
        <p className="flex items-center gap-3 text-sm text-label">
          <Mascot mood="think" size="sm" />
          {t("reviewsNone")}
        </p>
      ) : null}

      {others.length > 0 ? (
        <ul className="divide-y divide-border/60">
          {others.map((r) => (
            <li key={r.id} className="py-3">
              <ReviewItem review={r} code={code} />
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

function Summary({ summary }: { summary: ReviewSummary }) {
  const { t, plural } = useLocale();
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl bg-background-2/60 p-3 sm:flex-row sm:items-center sm:gap-6">
      <div className="w-full max-w-[420px]">
        <p className="text-xs font-semibold uppercase tracking-wide text-label">{t("reviewsHexTitle")}</p>
        {/* Computers: names around the hexagon. Phones: they would be ~9px there, so a list beside it. */}
        <ReviewHexagon scores={summary} className="hidden sm:block" />
        <div className="mt-2 flex items-center gap-4 sm:hidden">
          <ReviewHexagon scores={summary} labels={false} className="w-28 shrink-0" />
          <ScoreList scores={summary} className="flex-1 grid-cols-1 gap-y-1.5" />
        </div>
      </div>
      <div className="space-y-2 text-center sm:text-left">
        <div>
          <p className="text-xs text-label">{t("reviewsRecommendQ")}</p>
          <p className="text-2xl font-bold text-primary">{summary.recommend_pct}%</p>
        </div>
        <p className="text-xs text-label">{plural(summary.count, "reviewsCount")}</p>
        <p className="max-w-56 text-[11px] text-label">{t("reviewsHexHint")}</p>
      </div>
    </div>
  );
}

const AI_SUMMARY_MIN = 3;

/**
 * The AI's overview of the published reviews, shown when the student asks for
 * it (a button). Made on the server and saved until the reviews change, so a
 * click usually shows the saved one at once. Fewer than 3 reviews: a short
 * note instead; the AI off or failing: a short message.
 */
function AISummary({ code, reviewCount }: { code: string; reviewCount: number }) {
  const { t, locale } = useLocale();
  const [open, setOpen] = useState(false);
  const { data, isPending, isError, refetch, isFetching } = useReviewAISummary(code, locale, reviewCount, open);
  if (reviewCount < AI_SUMMARY_MIN || data?.status === "too_few") {
    return (
      <p className="flex items-center gap-2 text-xs text-label">
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        {t("reviewsAiSoon").replace("{n}", String(data?.status === "too_few" ? data.min : AI_SUMMARY_MIN))}
      </p>
    );
  }
  if (!open) {
    return (
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Sparkles className="h-4 w-4" />
        {t("reviewsAiButton")}
      </Button>
    );
  }
  if (isError || data?.status === "unavailable") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-dashed border-border px-3 py-2.5 text-sm text-label" role="status">
        <span className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
          <Sparkles className="h-4 w-4 shrink-0" />
          {t("reviewsAiUnavailable")}
        </span>
        <span className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => void refetch()} disabled={isFetching} aria-busy={isFetching}>
            <RotateCw className={cn("h-4 w-4", isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden />
            {t("retry")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
            {t("reviewsAiHide")}
          </Button>
        </span>
      </div>
    );
  }
  if (isPending) {
    return (
      <p className="flex items-center gap-2 rounded-2xl border border-dashed border-border px-3 py-2.5 text-sm text-label" aria-live="polite">
        <Sparkles className="h-4 w-4 shrink-0 animate-pulse motion-reduce:animate-none" />
        {t("reviewsAiLoading")}
      </p>
    );
  }
  if (data?.status !== "ready") return null;
  return <AISummaryCard summary={data.summary} onHide={() => setOpen(false)} />;
}

/** Text pieces split after spaces: the typing below shows them word by word. */
const words = (text: string) => text.split(/(?<=\s)/);
const TYPE_MS = 45;

/**
 * Shows the summary word by word, the way the chat's answers appear: first
 * the overview, then each point. (The summary is already complete; this is
 * only how it is shown. Less motion asked for: all at once.)
 */
function useTyping(parts: string[]) {
  const pieces = parts.map(words);
  const total = pieces.reduce((n, p) => n + p.length, 0);
  const key = parts.join("\n");
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? total : 0));
  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(total);
      return;
    }
    setShown(0);
    const timer = window.setInterval(() => {
      setShown((n) => {
        if (n + 1 >= total) window.clearInterval(timer);
        return Math.min(total, n + 1);
      });
    }, TYPE_MS);
    return () => window.clearInterval(timer);
  }, [key, total]);
  let start = 0;
  const visible = pieces.map((p) => {
    const text = p.slice(0, Math.max(0, shown - start)).join("");
    start += p.length;
    return text;
  });
  return { visible, done: shown >= total };
}

function AISummaryCard({ summary: s, onHide }: { summary: ReviewAISummary; onHide: () => void }) {
  const { t } = useLocale();
  const { visible, done } = useTyping([s.summary, ...s.liked, ...s.warnings]);
  const text = visible[0];
  const liked = visible.slice(1, 1 + s.liked.length).filter(Boolean);
  const warnings = visible.slice(1 + s.liked.length).filter(Boolean);
  // The blinking caret sits at the end of whatever is being typed now.
  const typingIn = done ? "" : warnings.length ? "warnings" : liked.length ? "liked" : "summary";
  return (
    <section className="space-y-2.5 rounded-2xl border border-brand/25 bg-background-2/50 p-3" aria-label={t("reviewsAiTitle")} aria-busy={!done}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-primary">
          <Sparkles className={cn("h-4 w-4 text-brand dark:text-primary", !done && "animate-pulse")} />
          {t("reviewsAiTitle")}
        </h3>
        <button type="button" onClick={onHide} className="tap relative text-xs font-semibold text-label hover:text-primary">
          {t("reviewsAiHide")}
        </button>
      </div>
      <p className="text-sm text-primary [overflow-wrap:anywhere]">
        {text}
        {typingIn === "summary" ? <Caret /> : null}
      </p>
      {liked.length > 0 || warnings.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <AIPoints title={t("reviewsAiLiked")} items={liked} good caret={typingIn === "liked"} />
          <AIPoints title={t("reviewsAiWarnings")} items={warnings} caret={typingIn === "warnings"} />
        </div>
      ) : null}
      {done ? (
        <p className="text-[11px] text-label">
          {t("reviewsAiBasedOn").replace("{n}", String(s.review_count))} · {t("reviewsAiNote")}
        </p>
      ) : null}
    </section>
  );
}

/** The blinking bar after the text being typed. */
function Caret() {
  return <span aria-hidden="true" className="ml-0.5 inline-block h-[1em] w-0.5 translate-y-[0.15em] animate-pulse bg-brand dark:bg-primary" />;
}

function AIPoints({ title, items, good, caret }: { title: string; items: string[]; good?: boolean; caret?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className={cn("flex items-center gap-1 text-xs font-semibold", good ? "text-green-700 dark:text-green-400" : "text-amber-800 dark:text-amber-300")}>
        {good ? <ThumbsUp className="h-3.5 w-3.5" /> : <TriangleAlert className="h-3.5 w-3.5" />}
        {title}
      </p>
      <ul className="mt-1 space-y-0.5 text-sm text-primary">
        {items.map((item, i) => (
          // Index keys: while typing, the text of an item changes word by word.
          <li key={i} className="flex gap-1.5 [overflow-wrap:anywhere]">
            <span aria-hidden="true" className="text-label">•</span>
            <span>
              {item}
              {caret && i === items.length - 1 ? <Caret /> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReviewItem({ review, code, onEdit }: { review: CourseReview; code: string; onEdit?: () => void }) {
  const { t, locale } = useLocale();
  const helpful = useReviewHelpful();
  const remove = useDeleteReview(code);
  const [reporting, setReporting] = useState(false);
  const [scoresOpen, setScoresOpen] = useState(false);
  return (
    <div className={cn("flex gap-3", review.mine && "rounded-2xl border border-brand/30 bg-background-2/40 p-3")}>
      {/* This student's scores as a small hexagon: a tap shows them as numbers (phones have no hover). */}
      <button
        type="button"
        onClick={() => setScoresOpen((v) => !v)}
        aria-expanded={scoresOpen}
        aria-label={t(scoresOpen ? "reviewsHideScores" : "reviewsShowScores")}
        className="tap relative shrink-0 self-start rounded-xl hover:bg-background-2"
      >
        <ReviewHexagon scores={review} size="sm" />
      </button>
      <div className="min-w-0 flex-1 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {review.mine ? <span className="rounded-lg bg-brand px-2 py-0.5 text-xs font-semibold text-white">{t("reviewsMine")}</span> : null}
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold",
            review.recommend ? "bg-green-50 text-green-700" : "bg-red-50 text-red-800",
          )}
        >
          {review.recommend ? <ThumbsUp className="h-3 w-3" /> : <ThumbsDown className="h-3 w-3" />}
          {t(review.recommend ? "reviewsRecommends" : "reviewsNotRecommends")}
        </span>
      </div>

      {review.mine && review.status !== "ok" ? (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
          {review.status === "checking" ? <Clock className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {t(review.status === "checking" ? "reviewsChecking" : review.status === "held" ? "reviewsHeld" : "reviewsRejected")}
        </p>
      ) : null}

      <p className="whitespace-pre-wrap text-sm text-primary [overflow-wrap:anywhere]">{review.text}</p>
      {scoresOpen ? <ScoreList scores={review} className="max-w-md grid-cols-1 rounded-xl bg-background-2/60 p-3 sm:grid-cols-2" /> : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-label">
        <button
          type="button"
          onClick={() => setScoresOpen((v) => !v)}
          aria-expanded={scoresOpen}
          className="tap relative inline-flex items-center gap-0.5 font-semibold text-brand hover:underline dark:text-primary"
        >
          {t(scoresOpen ? "reviewsHideScores" : "reviewsShowScores")}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", scoresOpen && "rotate-180")} aria-hidden />
        </button>
        <span>
          {t(TERM_KEY[review.taken_term])} {review.taken_year} · {formatRelativeTime(review.created_at, locale)}
          {review.edited_at ? ` · ${t("reviewsEdited")}` : ""}
        </span>
        {review.author_name ? (
          <Link to={`/users/${review.author_id}`} className="tap relative font-semibold text-brand hover:underline dark:text-primary">
            {review.author_name}
          </Link>
        ) : null}
        {review.mine ? (
          <>
            <button type="button" onClick={onEdit} className="tap relative inline-flex items-center gap-1 font-semibold text-brand hover:underline dark:text-primary">
              <PenLine className="h-3.5 w-3.5" />
              {t("reviewsEdit")}
            </button>
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => window.confirm(t("reviewsDeleteConfirm")) && remove.mutate()}
              className="tap relative inline-flex items-center gap-1 font-semibold text-label hover:text-error"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t("reviewsDelete")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              aria-pressed={review.helped_by_me}
              disabled={helpful.isPending}
              onClick={() => helpful.mutate({ id: review.id, helpful: !review.helped_by_me })}
              className={cn(
                "tap relative inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold transition-colors",
                review.helped_by_me ? "border-brand bg-brand text-white" : "border-border text-primary hover:bg-background-2",
              )}
            >
              <ThumbsUp className="h-3.5 w-3.5" />
              {t("reviewsHelpful")} {review.helpful > 0 ? review.helpful : ""}
            </button>
            <button type="button" onClick={() => setReporting((v) => !v)} className="tap relative inline-flex items-center gap-1 hover:text-primary">
              <Flag className="h-3.5 w-3.5" />
              {t("reviewsReport")}
            </button>
          </>
        )}
      </div>
      {reporting ? <ReportForm id={review.id} onDone={() => setReporting(false)} /> : null}
      </div>
    </div>
  );
}

function ReportForm({ id, onDone }: { id: number; onDone: () => void }) {
  const { t } = useLocale();
  const report = useReportReview();
  const [reason, setReason] = useState("");
  if (report.isSuccess) return <p className="text-xs text-green-700">{t("reviewsReported")}</p>;
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        report.mutate({ id, reason: reason.trim() });
      }}
    >
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={300}
        placeholder={t("reviewsReportReason")}
        aria-label={t("reviewsReportReason")}
        className="min-w-0 basis-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-primary outline-none focus:border-brand sm:basis-auto sm:flex-1"
      />
      <Button type="submit" size="sm" variant="secondary" className="h-8" disabled={report.isPending}>
        {t("reviewsReportSend")}
      </Button>
      <Button type="button" size="sm" variant="ghost" className="h-8" onClick={onDone}>
        {t("cancel")}
      </Button>
      {report.isError ? (
        <p className="w-full text-xs text-error">{getErrorStatus(report.error) === 409 ? t("reviewsReportedAlready") : t("reviewsFailed")}</p>
      ) : null}
    </form>
  );
}

/** One row of 1–5 buttons, the ends labelled under them ("easy … hard"), so a row is only as wide as its buttons. */
function ScorePicker({ id, label, low, high, value, missing, onChange }: {
  id: string;
  label: string;
  low: string;
  high: string;
  value: number;
  /** Publish was pressed without this score: say so here. */
  missing: boolean;
  onChange: (v: number) => void;
}) {
  const { t } = useLocale();
  return (
    // Phones: "low → high" goes on the name's line and the buttons fill the width,
    // so each score takes two rows, not three (the name beside the buttons didn't fit).
    <fieldset id={id} aria-describedby={missing ? `${id}-missing` : undefined} className="scroll-mt-24">
      <legend className={cn("text-xs font-semibold", missing ? "text-error" : "text-label")}>
        {label}
        <span className="font-normal text-label sm:hidden">
          {" · "}
          {low} → {high}
        </span>
      </legend>
      <div className="mt-1 inline-flex flex-col max-sm:flex max-sm:w-full">
      <div className="flex items-center gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={value === n}
            aria-label={`${label}: ${n}/5`}
            onClick={() => onChange(n)}
            className={cn(
              "h-10 w-10 rounded-lg border text-sm font-semibold transition-colors max-sm:flex-1 sm:h-8 sm:w-8",
              value === n ? "border-brand bg-brand text-white" : "border-border bg-surface text-primary hover:bg-background-2",
            )}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="mt-0.5 flex justify-between gap-2 text-[11px] leading-tight text-label max-sm:hidden">
        <span>{low}</span>
        <span className="text-right">{high}</span>
      </div>
      </div>
      {missing ? (
        <p id={`${id}-missing`} className="mt-1 flex items-center gap-1 text-xs font-semibold text-error">
          <CircleAlert className="h-3.5 w-3.5" aria-hidden />
          {t("reviewsChooseScore")}
        </p>
      ) : null}
    </fieldset>
  );
}

/** The last term that has ended: before June the autumn before, else this spring. */
function lastFinishedTerm(d: Date): { term: ReviewTerm; year: number } {
  return d.getMonth() < 5 ? { term: "fall", year: d.getFullYear() - 1 } : { term: "spring", year: d.getFullYear() };
}

function ReviewForm({ code, initial, onDone }: { code: string; initial?: CourseReview; onDone: () => void }) {
  const { t, locale } = useLocale();
  const save = useSaveReview(code);
  const now = new Date().getFullYear();
  const last = lastFinishedTerm(new Date());
  // "Recommend?" starts unanswered (null): a preset Yes would count for students who never chose it.
  const [form, setForm] = useState<Omit<ReviewInput, "recommend"> & { recommend: boolean | null }>({
    difficulty: initial?.difficulty ?? 0,
    workload: initial?.workload ?? 0,
    usefulness: initial?.usefulness ?? 0,
    interest: initial?.interest ?? 0,
    practical: initial?.practical ?? 0,
    beginner: initial?.beginner ?? 0,
    recommend: initial?.recommend ?? null,
    text: initial?.text ?? "",
    taken_year: initial?.taken_year ?? last.year,
    taken_term: initial?.taken_term ?? last.term,
  });
  const textLen = form.text.trim().length;
  const missingScores = SCORES.filter((s) => !(form[s.key] > 0));
  const needRecommend = form.recommend === null;
  const needText = textLen < 20;
  const complete = missingScores.length === 0 && !needRecommend && !needText;
  // Publish pressed with something missing: the list turns red and the empty groups say what to do.
  const [tried, setTried] = useState(false);
  const stillNeeded = [
    ...missingScores.map((s) => t(s.label)),
    ...(needRecommend ? [t("reviewsNeedRecommend")] : []),
    ...(needText ? [t("reviewsNeedText").replace("{n}", String(textLen))] : []),
  ];

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!complete || form.recommend === null) {
      setTried(true);
      // Take the student to the first thing that is missing.
      const first = missingScores[0] ? `review-${missingScores[0].key}` : needRecommend ? "review-recommend" : "review-text";
      const el = document.getElementById(first);
      el?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      (el?.matches("textarea") ? el : el?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
      return;
    }
    save.mutate({ ...form, recommend: form.recommend, text: form.text.trim() }, { onSuccess: onDone });
  }

  let problem: string | undefined;
  if (save.isError) {
    const r = restrictionFrom(save.error);
    problem =
      getErrorData(save.error)?.code === "breaks_rules"
        ? t("reviewsBreaksRules")
        : r?.kind === "mute"
          ? `${t("reviewsMuted")} ${restrictionText(r, t, locale)}`
          : t("reviewsFailed");
  }

  return (
    <form
      className="space-y-3 rounded-2xl border border-border bg-surface p-3"
      onSubmit={submit}
      noValidate
    >
      {/* The hexagon beside the scores only when there is room for both; else under them. */}
      <div className="flex flex-col items-center gap-3 xl:flex-row xl:items-start">
        <div className="grid w-full gap-x-6 gap-y-3 sm:w-auto sm:grid-cols-2">
          {SCORES.map((s) => (
            <ScorePicker
              key={s.key}
              id={`review-${s.key}`}
              label={t(s.label)}
              low={t(s.low)}
              high={t(s.high)}
              value={form[s.key]}
              missing={tried && !(form[s.key] > 0)}
              onChange={(v) => setForm({ ...form, [s.key]: v })}
            />
          ))}
        </div>
        {/* The shape the student is drawing, as they choose. Not on phones: its names would be ~9px, and the buttons show the scores. */}
        <ReviewHexagon scores={form} className="hidden w-full max-w-[320px] shrink-0 sm:block xl:ml-auto" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <fieldset id="review-recommend" className="scroll-mt-24" aria-describedby={tried && needRecommend ? "review-recommend-missing" : undefined}>
          <legend className={cn("text-xs font-semibold", tried && needRecommend ? "text-error" : "text-label")}>{t("reviewsRecommendQ")}</legend>
          <div className="mt-1 inline-flex rounded-xl border border-border bg-surface p-0.5 text-sm font-semibold">
            {([true, false] as const).map((v) => (
              <button
                key={String(v)}
                type="button"
                aria-pressed={form.recommend === v}
                onClick={() => setForm({ ...form, recommend: v })}
                className={cn("tap relative rounded-lg px-3 py-1", form.recommend === v ? "bg-brand text-white" : "text-label hover:text-primary")}
              >
                {t(v ? "reviewsYes" : "reviewsNo")}
              </button>
            ))}
          </div>
          {tried && needRecommend ? (
            <p id="review-recommend-missing" className="mt-1 flex items-center gap-1 text-xs font-semibold text-error">
              <CircleAlert className="h-3.5 w-3.5" aria-hidden />
              {t("reviewsChooseYesNo")}
            </p>
          ) : null}
        </fieldset>
      </div>
      <fieldset>
        <legend className="text-xs font-semibold text-label">{t("reviewsTaken")}</legend>
        <div className="mt-1 flex gap-2">
          <select
            value={form.taken_term}
            onChange={(e) => setForm({ ...form, taken_term: e.target.value as ReviewTerm })}
            aria-label={t("reviewsTermLabel")}
            className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-sm text-primary"
          >
            {(Object.keys(TERM_KEY) as ReviewTerm[]).map((term) => (
              <option key={term} value={term}>{t(TERM_KEY[term])}</option>
            ))}
          </select>
          <select
            value={form.taken_year}
            onChange={(e) => setForm({ ...form, taken_year: Number(e.target.value) })}
            aria-label={t("reviewsYearLabel")}
            className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-sm text-primary"
          >
            {Array.from({ length: 8 }, (_, i) => now - i).map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </div>
      </fieldset>
      <label className="block text-xs font-semibold text-label">
        {t("reviewsTextLabel")}
        <textarea
          id="review-text"
          value={form.text}
          aria-invalid={tried && needText}
          onChange={(e) => setForm({ ...form, text: e.target.value })}
          rows={4}
          maxLength={2000}
          placeholder={t("reviewsTextPlaceholder")}
          className={cn(
            "mt-1 w-full scroll-mt-24 resize-y rounded-xl border bg-surface px-3 py-2 text-sm text-primary outline-none placeholder:text-placeholder focus:border-brand",
            tried && needText ? "border-error" : "border-border",
          )}
        />
      </label>
      <p className="flex flex-wrap justify-between gap-2 text-xs text-label">
        <span>{t("reviewsAnonymous")}</span>
        <span>{textLen}/2000</span>
      </p>
      {stillNeeded.length > 0 ? (
        <p
          className={cn(
            "flex items-start gap-1.5 rounded-xl px-3 py-2 text-xs",
            tried ? "bg-red-50 font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200" : "bg-background-2/70 text-label",
          )}
          role="status"
        >
          {tried ? <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
          <span>
            {t("reviewsStillNeeded")} {stillNeeded.join(", ")}
          </span>
        </p>
      ) : null}
      {problem ? <p className="text-sm text-error" role="alert">{problem}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {t("reviewsSend")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
