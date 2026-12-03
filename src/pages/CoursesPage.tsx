// Courses (Sprint 6, story 16): a program's courses by semester. Opens on the
// student's own program and current semester; other programs can be browsed;
// any course can be found by code or name. Each course links to its card.
import { LoadError } from "@/shared/ui/LoadError";
import {
  courseSlug, currentSemester, useCourseSearch, useCurriculum, useMyProgram, useMyReviews, usePrograms, useSetMyProgram,
  type CourseRef, type CurriculumItem, type Program, type ReviewBrief,
} from "@/features/courses/api";
import { ELECTIVE_ORDERS, asElectiveOrder, orderByReviews, type ElectiveOrder } from "@/features/courses/electiveOrder";
import { facultyName, fill, kindKey, levelKey } from "@/features/courses/labels";
import { useAuth } from "@/app/AuthContext";
import { useLocale } from "@/i18n/LocaleContext";
import { isStaffRole } from "@/features/moderation/api";
import { cn } from "@/shared/lib/cn";
import { useIsPhone } from "@/shared/lib/media";
import { Button } from "@/shared/ui/Button";
import { Card } from "@/shared/ui/Card";
import { Mascot } from "@/shared/ui/Mascot";
import { PageSkeleton } from "@/shared/ui/Skeleton";
import { ArrowDownUp, BookOpen, ChevronDown, GraduationCap, MessageSquareText, Search, Shuffle, ThumbsUp, X } from "lucide-react";
import { MyReviews } from "@/features/courses/components/MyReviews";
import { RatingChip } from "@/features/courses/components/RatingChip";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

export function CoursesPage() {
  const { t } = useLocale();
  usePageTitle(t("courses"));
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const { data: myReviews } = useMyReviews();
  const { data: programs, isError: programsFailed } = usePrograms();
  const { data: mine, isPending: minePending } = useMyProgram();
  const [choosing, setChoosing] = useState(false);
  // "Other programs": the searchable list under the program's title.
  const [browseOpen, setBrowseOpen] = useState(false);
  const [q, setQ] = useState("");

  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true, preventScrollReset: true });
  };

  const browsing = params.get("program");
  const programCode = browsing ?? mine?.program_code;
  const program = programs?.find((p) => p.code === programCode);
  const isMine = Boolean(mine && programCode === mine.program_code);
  // The student's own entry year when that curriculum exists, else the newest.
  const askedYear = Number(params.get("year")) || (isMine ? mine!.entry_year : 0);
  const year = program && askedYear && program.years.includes(askedYear) ? askedYear : 0;
  const track = params.get("track") ?? "";
  const { data: loaded, isPending: loadedPending, isError: curriculumFailed } = useCurriculum(programCode, year, track);
  // While another program loads, the previous one is kept as a placeholder: don't show it under the new title.
  const stale = Boolean(loaded && loaded.program_code !== programCode);
  const curriculum = stale ? undefined : loaded;
  const curriculumPending = loadedPending || stale;

  const numbers = curriculum?.semesters.map((s) => s.number) ?? [];
  // The current semester, within the plan (a 4-semester master's plan never shows "semester 5").
  const nowSemester =
    isMine && mine && numbers.length > 0 ? Math.min(currentSemester(mine.entry_year), Math.max(...numbers)) : undefined;
  const asked = params.get("sem");
  const sem = asked && (asked === "all" || numbers.includes(Number(asked))) ? asked : nowSemester ? String(nowSemester) : "all";
  const shown = curriculum?.semesters.filter((s) => sem === "all" || String(s.number) === sem) ?? [];
  // Electives ordered by their reviews (?order=); required courses keep their place.
  const order = asElectiveOrder(params.get("order"));
  const hasChoices = Boolean(
    curriculum &&
      (curriculum.semesters.some((s) => s.items.some((it) => (it.options?.length ?? 0) > 1)) ||
        Object.values(curriculum.electives).some((l) => l.length > 1)),
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Card>
        <h1 className="flex items-center gap-2 text-xl font-bold text-primary">
          <GraduationCap className="h-6 w-6" />
          {t("courses")}
        </h1>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-label">{t("coursesSubtitle")}</p>
          {/* Jumps to your reviews at the bottom of the page. */}
          <a
            href="#my-reviews"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById("my-reviews")?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
            }}
            className="tap relative inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-primary hover:bg-background-2"
          >
            <MessageSquareText className="h-3.5 w-3.5" />
            {t("profileReviewsTab")}
            {myReviews && myReviews.length > 0 ? <span className="rounded-full bg-brand px-1.5 text-[10px] text-white">{myReviews.length}</span> : null}
          </a>
        </div>
        <CourseSearch q={q} setQ={setQ} />
      </Card>

      {programsFailed ? <p className="text-sm text-error">{t("coursesLoadFailed")}</p> : null}

      {!minePending && programs && (choosing || (!mine && !browsing)) ? (
        <ProgramChooser
          programs={programs}
          initial={mine ?? undefined}
          onDone={(code) => {
            setChoosing(false);
            set({ program: null, year: null, track: null, sem: null });
            void code;
          }}
          onCancel={mine ? () => setChoosing(false) : undefined}
        />
      ) : null}

      {programCode && program && !choosing ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-primary">{program.title}</h2>
              <p className="mt-0.5 text-xs text-label">
                {[t(levelKey(program.level)) + (program.tag ? ` ${program.tag}` : ""), program.lang, facultyName(program.faculty, t), program.code]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {browsing && mine ? (
                <Button size="sm" variant="secondary" onClick={() => set({ program: null, year: null, track: null, sem: null })}>
                  {t("coursesBackToMine")}
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" aria-expanded={browseOpen} onClick={() => setBrowseOpen((o) => !o)}>
                <Shuffle className="h-4 w-4" />
                {t("coursesBrowse")}
              </Button>
              {mine ? (
                <Button size="sm" variant="ghost" onClick={() => setChoosing(true)}>
                  {t("coursesChangeProgram")}
                </Button>
              ) : null}
            </div>
          </div>
          {browseOpen ? (
            <ProgramList
              programs={programs ?? []}
              current={programCode}
              autoFocus
              onClose={() => setBrowseOpen(false)}
              onPick={(code) => {
                setBrowseOpen(false);
                if (code !== programCode) set({ program: code, year: null, track: null, sem: "all" });
              }}
            />
          ) : null}

          {curriculum ? (
            <>
              {isMine && askedYear && curriculum.year !== askedYear ? (
                <p className="rounded-xl bg-background-2 px-3 py-2 text-xs text-label">
                  {fill(t("coursesOtherYear"), { year: curriculum.year, entry: askedYear })}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("coursesSemester").replace("{n}", "")}>
                  {[{ id: "all", label: t("coursesAllSemesters") }, ...curriculum.semesters.map((s) => ({ id: String(s.number), label: String(s.number) }))].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={sem === tab.id}
                      onClick={() => set({ sem: tab.id })}
                      className={cn(
                        "relative min-h-10 min-w-10 rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors",
                        sem === tab.id ? "border-brand bg-brand text-white" : "border-border bg-surface text-primary hover:bg-background-2",
                      )}
                    >
                      {tab.label}
                      {nowSemester && tab.id === String(nowSemester) ? (
                        <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-surface" aria-label={t("coursesNow")} />
                      ) : null}
                    </button>
                  ))}
                </div>
                {curriculum.tracks.length > 1 ? (
                  <select
                    value={curriculum.track}
                    onChange={(e) => set({ track: e.target.value })}
                    aria-label={t("coursesTrack")}
                    className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-sm text-primary"
                  >
                    {curriculum.tracks.map((tr) => (
                      <option key={tr} value={tr}>{tr}</option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs text-label">{curriculum.track} · {curriculum.year}</span>
                )}
                {hasChoices ? (
                  <label className="relative ml-auto inline-flex items-center">
                    <span className="sr-only">{t("coursesOrder")}</span>
                    <ArrowDownUp className="pointer-events-none absolute left-2.5 h-4 w-4 text-label" aria-hidden />
                    <select
                      value={order}
                      onChange={(e) => set({ order: e.target.value || null })}
                      title={t("coursesOrder")}
                      className={cn(
                        "h-9 rounded-xl border bg-surface pl-8 pr-2 text-sm font-semibold text-primary",
                        order ? "border-brand" : "border-border",
                      )}
                    >
                      {ELECTIVE_ORDERS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.id ? t(o.key) : `${t("coursesOrder")}: ${t(o.key)}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              {order && hasChoices ? <p className="-mt-2 text-xs text-label">{t("coursesOrderHint")}</p> : null}

              <div className="space-y-5">
                {shown.map((s) => (
                  <section key={s.number}>
                    <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary">
                      {fill(t("coursesSemester"), { n: s.number })}
                      <span className="font-normal text-label">· {fill(t("coursesEcts"), { n: s.ects })}</span>
                      {nowSemester === s.number ? <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-semibold text-accent">{t("coursesNow")}</span> : null}
                    </h3>
                    <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
                      {s.items.map((it, i) => (
                        <ItemRow key={i} item={it} ratings={curriculum.ratings} order={order} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>

              <ElectiveLists lists={curriculum.electives} ratings={curriculum.ratings} order={order} />
            </>
          ) : curriculumPending ? (
            <PageSkeleton rows={2} title={false} />
          ) : curriculumFailed ? (
            <p className="text-sm text-error">{t("coursesLoadFailed")}</p>
          ) : (
            <div className="flex items-center gap-3 rounded-2xl bg-background-2 p-4 text-sm text-primary">
              <Mascot mood="think" size="sm" />
              <div>
                <p>{t("coursesNoCurriculum")}</p>
                {isStaffRole(user?.role) ? (
                  <Link to="/admin?section=courses" className="text-sm font-semibold text-brand hover:underline dark:text-primary">
                    {t("coursesNoCurriculumAdmin")}
                  </Link>
                ) : null}
              </div>
            </div>
          )}
        </Card>
      ) : null}

      {/* Every course you reviewed (only you see this: reviews are anonymous to others). */}
      <Card id="my-reviews" className="scroll-mt-20 space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold text-primary">
          <MessageSquareText className="h-5 w-5" />
          {t("profileReviewsTab")}
        </h2>
        <MyReviews />
      </Card>
    </div>
  );
}

function CourseLink({ course, className }: { course: CourseRef; className?: string }) {
  return (
    <Link to={`/courses/${courseSlug(course.code)}`} viewTransition className={cn("hover:underline", className)}>
      {course.name || course.code}
    </Link>
  );
}

/**
 * How an elective is rated, in the measure the list is ordered by: a thumbs-up
 * with the recommend %, "difficulty 2.1/5" or "useful 4.5/5". Nothing without reviews.
 */
function ElectiveScore({ rating, order }: { rating?: ReviewBrief; order: ElectiveOrder }) {
  const { t } = useLocale();
  if (!rating || rating.count === 0) return null;
  const text =
    order === "easiest"
      ? fill(t("coursesScoreDifficulty"), { n: rating.difficulty.toFixed(1) })
      : order === "useful"
        ? fill(t("coursesScoreUseful"), { n: rating.usefulness.toFixed(1) })
        : null;
  const title = fill(t("coursesRatingTitle"), { pct: rating.recommend_pct, n: rating.count });
  return (
    <span title={title} className="ml-1.5 inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-green-700 dark:text-green-400">
      {text ?? (
        <>
          <ThumbsUp className="h-3 w-3" aria-hidden />
          {rating.recommend_pct}%
        </>
      )}
    </span>
  );
}

function ItemRow({ item, ratings, order }: { item: CurriculumItem; ratings?: Record<string, ReviewBrief>; order: ElectiveOrder }) {
  const { t } = useLocale();
  const rating = item.course ? ratings?.[item.course.code] : undefined;
  if (item.course) {
    return (
      // The whole row opens the course (the link's ::after covers it), not just its name.
      <li className="relative flex items-center gap-3 bg-surface px-3 py-2.5 text-sm hover:bg-background-2/60">
        <span className="w-[4.5rem] shrink-0 font-mono text-xs font-semibold text-label">{item.course.code}</span>
        <span className="min-w-0 flex-1">
          <CourseLink course={item.course} className="font-medium text-primary after:absolute after:inset-0 after:content-['']" />
          {rating && rating.count > 0 ? <RatingChip rating={rating} className="mt-1 flex w-fit sm:hidden" /> : null}
        </span>
        {rating && rating.count > 0 ? <RatingChip rating={rating} className="hidden sm:inline-flex" /> : null}
        <span className="shrink-0 text-xs text-label">{fill(t("coursesEcts"), { n: item.ects })}</span>
      </li>
    );
  }
  return (
    <li className="bg-amber-50/60 px-3 py-2.5 text-sm dark:bg-amber-950/20">
      <div className="flex items-center gap-3">
        <span className="w-[4.5rem] shrink-0 text-xs font-semibold text-amber-800 dark:text-amber-300">{item.kind || "—"}</span>
        <span className="min-w-0 flex-1 font-medium text-primary">
          {item.label}
          <span className="ml-1.5 text-xs font-normal text-label">· {t(kindKey(item.kind ?? ""))}</span>
        </span>
        <span className="shrink-0 text-xs text-label">{fill(t("coursesEcts"), { n: item.ects })}</span>
      </div>
      {item.options && item.options.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 sm:pl-[5.25rem]">
          <span className="text-xs text-label">{t("coursesElectivePick")}:</span>
          {orderByReviews(item.options, ratings, order).map((o) =>
            o.name ? (
              <Link
                key={o.code}
                to={`/courses/${courseSlug(o.code)}`}
                viewTransition
                title={o.name}
                className="tap relative inline-flex max-w-full items-baseline rounded-full border border-border bg-surface px-2.5 py-1.5 text-xs text-primary hover:bg-background-2"
              >
                <span className="shrink-0 font-mono font-semibold">{o.code}</span>
                <span className="ml-1 truncate text-label">{o.name}</span>
                <ElectiveScore rating={ratings?.[o.code]} order={order} />
              </Link>
            ) : (
              <span key={o.code} className="rounded-full border border-dashed border-border px-2.5 py-0.5 font-mono text-xs font-semibold text-label">
                {o.code}
              </span>
            ),
          )}
        </div>
      ) : null}
    </li>
  );
}

function ElectiveLists({ lists, ratings, order }: { lists: Record<string, CourseRef[]>; ratings?: Record<string, ReviewBrief>; order: ElectiveOrder }) {
  const { t } = useLocale();
  const kinds = Object.keys(lists).filter((k) => lists[k].length > 0);
  if (kinds.length === 0) return null;
  return (
    // Opened while the electives are ordered: the order is what the student asked to see.
    <details className="group rounded-2xl border border-border/60" open={order ? true : undefined}>
      <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-sm font-semibold text-primary">
        {t("coursesElectiveLists")}
        <ChevronDown className="h-4 w-4 text-label transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t border-border/60 p-3">
        {kinds.map((k) => (
          <section key={k}>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-label">
              {k} · {t(kindKey(k))} ({lists[k].length})
            </h4>
            <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {orderByReviews(lists[k], ratings, order).map((c) => (
                <li key={c.code} className="flex gap-2 text-sm">
                  <span className="w-[4.5rem] shrink-0 font-mono text-xs font-semibold leading-5 text-label">{c.code}</span>
                  <span className="min-w-0">
                    <CourseLink course={c} className="text-primary" />
                    <ElectiveScore rating={ratings?.[c.code]} order={order} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}

/** A program's line in lists: "Computer Science · EN (10107)". */
const programLabel = (p: Program) => `${p.title} · ${p.lang}${p.tag ? ` · ${p.tag}` : ""} (${p.code})`;

/** Under a program's name: its level (Bachelor, Master…) and school, so the
 * level is never left to a group heading that may be scrolled away. */
function ProgramMeta({ p }: { p: Program }) {
  const { t } = useLocale();
  // Some programs (added by curriculum imports) have no school recorded.
  const school = p.faculty ? facultyName(p.faculty, t) : "";
  return (
    <span className="block truncate text-xs text-label">
      <span className="font-semibold text-primary/80">{t(levelKey(p.level))}{p.tag ? ` ${p.tag}` : ""}</span>
      {school ? ` · ${school}` : null}
    </span>
  );
}

/**
 * A program picker that works on phones: a search box (name, language or
 * code; every word a word start) over a short list that scrolls inside
 * itself, instead of a native <select> that a phone opens as a full-screen
 * list of ~100 programs. Programs with courses added come first, then the
 * rest grouped by level and school.
 */
function ProgramList({ programs, current, onPick, onClose, autoFocus = false }: {
  programs: Program[];
  current?: string;
  onPick: (code: string) => void;
  onClose?: () => void;
  autoFocus?: boolean;
}) {
  const { t } = useLocale();
  const [find, setFind] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    inputRef.current?.focus({ preventScroll: true });
    boxRef.current?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [autoFocus]);
  const groups = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (p: Program) => {
      if (words.length === 0) return true;
      const hay = `${p.title} ${p.lang} ${p.tag} ${p.code}`.toLowerCase().split(/[\s()·,-]+/);
      return words.every((w) => hay.some((h) => h.startsWith(w)));
    };
    const out = new Map<string, Program[]>();
    const ready = programs.filter((p) => p.years.length > 0 && matches(p));
    if (ready.length > 0) out.set(t("coursesWithCourses"), ready);
    for (const p of programs) {
      if (p.years.length > 0 || !matches(p)) continue;
      const key = p.faculty ? `${t(levelKey(p.level))} · ${facultyName(p.faculty, t)}` : t(levelKey(p.level));
      out.set(key, [...(out.get(key) ?? []), p]);
    }
    return [...out.entries()];
  }, [find, programs, t]);
  return (
    <div
      ref={boxRef}
      className="overflow-hidden rounded-xl border border-border bg-surface"
      onKeyDown={(e) => {
        if (e.key === "Escape" && onClose) onClose();
      }}
    >
      <div className="flex items-center gap-2 border-b border-border/60 pl-3 pr-1">
        <Search className="h-4 w-4 shrink-0 text-label" aria-hidden />
        <input
          ref={inputRef}
          value={find}
          onChange={(e) => setFind(e.target.value)}
          maxLength={60}
          placeholder={t("coursesSearchProgram")}
          aria-label={t("coursesSearchProgram")}
          className="min-w-0 flex-1 bg-transparent py-2.5 text-base text-primary outline-none placeholder:text-placeholder sm:text-sm"
        />
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            title={t("close")}
            className="tap relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-label hover:bg-background-2"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {groups.length === 0 ? (
        <p className="px-3 py-3 text-sm text-label">{t("coursesNoProgramFound")}</p>
      ) : (
        <ul className="max-h-72 overflow-y-auto overscroll-contain">
          {groups.map(([label, list]) => (
            <li key={label}>
              <p className="sticky top-0 z-[1] bg-background-2 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-label">{label}</p>
              <ul className="divide-y divide-border/40">
                {list.map((p) => (
                  <li key={p.code}>
                    <button
                      type="button"
                      onClick={() => onPick(p.code)}
                      aria-current={p.code === current ? "true" : undefined}
                      className={cn(
                        "flex min-h-11 w-full items-center px-3 py-2 text-left text-sm text-primary hover:bg-background-2",
                        p.code === current && "bg-brand/10",
                      )}
                    >
                      <span className="min-w-0">
                        <span className={cn("block", p.code === current && "font-semibold")}>{programLabel(p)}</span>
                        <ProgramMeta p={p} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProgramChooser({ programs, initial, onDone, onCancel }: {
  programs: Program[];
  initial?: { program_code: string; entry_year: number };
  onDone: (code: string) => void;
  onCancel?: () => void;
}) {
  const { t } = useLocale();
  const save = useSetMyProgram();
  const now = new Date();
  // Before September, this year's first-years haven't started yet.
  const latest = now.getMonth() + 1 >= 9 ? now.getFullYear() : now.getFullYear() - 1;
  // No future years: the newest is this autumn's first-years.
  const years = Array.from({ length: 7 }, (_, i) => latest - i);
  const [code, setCode] = useState(initial?.program_code ?? "");
  const [year, setYear] = useState(Math.min(initial?.entry_year ?? latest, latest));
  const field = "mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-primary outline-none focus:border-brand";
  // The list is open until a program is picked (first visit) or when tapped.
  const [picking, setPicking] = useState(!initial);
  const [tapped, setTapped] = useState(false);
  const chosen = programs.find((p) => p.code === code);
  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <Mascot mood="happy" size="sm" />
        <div>
          <h2 className="font-semibold text-primary">{t("coursesChooseTitle")}</h2>
          <p className="text-sm text-label">{t("coursesChooseHint")}</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <div className="min-w-0 text-xs font-semibold text-label">
          <span>{t("coursesProgram")}</span>
          {picking ? (
            <div className="mt-1 font-normal">
              <ProgramList
                programs={programs}
                current={code}
                autoFocus={tapped}
                onClose={code ? () => setPicking(false) : undefined}
                onPick={(c) => {
                  setCode(c);
                  setPicking(false);
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setTapped(true);
                setPicking(true);
              }}
              className={cn(field, "flex items-center justify-between gap-2 text-left font-normal")}
            >
              {chosen ? (
                <span className="min-w-0">
                  <span className="block truncate">{programLabel(chosen)}</span>
                  <ProgramMeta p={chosen} />
                </span>
              ) : (
                <span className="min-w-0 truncate text-placeholder">{t("coursesPickProgram")}</span>
              )}
              <ChevronDown className="h-4 w-4 shrink-0 text-label" aria-hidden />
            </button>
          )}
        </div>
        <label className="block text-xs font-semibold text-label">
          {t("coursesEntryYear")}
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} className={field}>
            {years.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </label>
      </div>
      {save.isError ? <p className="text-sm text-error">{t("coursesAdminFailed")}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!code || save.isPending}
          onClick={() => save.mutate({ program_code: code, entry_year: year }, { onSuccess: () => onDone(code) })}
        >
          <BookOpen className="h-4 w-4" />
          {t("coursesSaveProgram")}
        </Button>
        {onCancel ? (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

/** Search any course by code or name; results link to the course. */
function CourseSearch({ q, setQ }: { q: string; setQ: (v: string) => void }) {
  const { t } = useLocale();
  // The full hint doesn't fit a phone's box: a short one there.
  const hint = t(useIsPhone() ? "coursesSearchShort" : "coursesSearchPlaceholder");
  const [debounced, setDebounced] = useState(q);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(timer);
  }, [q]);
  const search = useCourseSearch(debounced);
  const { data, isFetching } = search;
  const results = useMemo(() => (debounced.trim().length >= 2 ? (data ?? []) : []), [data, debounced]);
  return (
    <div className="mt-4">
      <div className="flex items-center gap-2 rounded-2xl border-2 border-primary/80 bg-surface px-3 py-0.5 focus-within:border-brand">
        <Search className="h-5 w-5 shrink-0 text-label" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={100}
          placeholder={hint}
          aria-label={t("coursesSearchPlaceholder")}
          className="h-11 min-w-0 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-placeholder"
        />
      </div>
      {debounced.trim().length >= 2 ? (
        results.length > 0 ? (
          <ul className="mt-2 max-h-80 divide-y divide-border/60 overflow-y-auto rounded-2xl border border-border/60">
            {results.map((c) => (
              <li key={c.code}>
                <Link to={`/courses/${courseSlug(c.code)}`} viewTransition className="flex items-center gap-3 bg-surface px-3 py-2 text-sm hover:bg-background-2">
                  <span className="w-[4.5rem] shrink-0 font-mono text-xs font-semibold text-label">{c.code}</span>
                  <span className="min-w-0 flex-1 text-primary">{c.name}</span>
                  <span className="shrink-0 text-xs text-label">{fill(t("coursesEcts"), { n: c.ects })}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : search.isError ? (
          <LoadError className="py-3" onRetry={() => void search.refetch()} retrying={isFetching} />
        ) : !isFetching ? (
          <p className="mt-2 text-sm text-label">{fill(t("coursesSearchEmpty"), { q: debounced.trim() })}</p>
        ) : null
      ) : null}
    </div>
  );
}
