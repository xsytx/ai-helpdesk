import { faqText } from "@/entities/faq";
import { faqMatches } from "@/features/chat/components/FaqPanel";
import { courseSlug, useCourseSearch } from "@/features/courses/api";
import { useFaqs } from "@/features/faq/api";
import { useThreadSearch } from "@/features/forum/api";
import { CreateThreadDialog } from "@/features/forum/components/CreateThreadDialog";
import { useMapPoints } from "@/features/locations/mapPoints";
import { parseRoomCode, searchPlaces, type PlaceKind } from "@/features/locations/places";
import { pointPlaces } from "@/features/locations/pointPlaces";
import { useLocale } from "@/i18n/LocaleContext";
import { cn } from "@/shared/lib/cn";
import { highlight, searchWords } from "@/shared/lib/highlight";
import { useModalFocus } from "@/shared/lib/modalFocus";
import { Button } from "@/shared/ui/Button";
import { LoadError } from "@/shared/ui/LoadError";
import {
  Armchair, ArrowRight, BookOpen, Building2, CheckCircle2, ConciergeBell, CornerDownLeft, DoorOpen, GraduationCap,
  HelpCircle, Loader2, MapPin, MessageSquare, MessageSquarePlus, Presentation, Rotate3d, Search, Sparkles,
  UtensilsCrossed, X, type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { SEARCH_SHORTCUT } from "./GlobalSearch";

/** Results per group; the group's "All results" opens its own page. */
const PER_GROUP = 3;
/** Wait this long after typing before asking the server (forum, courses). */
const DEBOUNCE_MS = 200;

const PLACE_ICON: Record<PlaceKind, LucideIcon> = {
  block: Building2, food: UtensilsCrossed, study: BookOpen, service: ConciergeBell, rest: Armchair, entrance: DoorOpen, tour: Rotate3d, room: Presentation,
};

const EXAMPLES: Record<string, string[]> = {
  en: ["dorm", "F205", "GPA", "canteen"],
  ru: ["общежитие", "F205", "GPA", "столовая"],
  kz: ["жатақхана", "F205", "GPA", "асхана"],
};

/** A course code typed on its own ("CSS 331", "mat101"): courses go first. */
const COURSE_CODE = /^\s*[a-z]{2,4}\s*\d{3}\s*$/i;

type GroupId = "forum" | "faq" | "places" | "courses";

interface Item {
  key: string;
  to: string;
  icon: LucideIcon;
  title: ReactNode;
  sub?: ReactNode;
  /** "All results" at the end of a group. */
  more?: boolean;
}

interface Group {
  id: GroupId;
  label: string;
  items: Item[];
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

export default function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale, plural } = useLocale();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [forumDraft, setForumDraft] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  useModalFocus(boxRef, open, () => inputRef.current);

  const text = q.trim();
  const words = useMemo(() => searchWords(text), [text]);
  const serverQ = useDebounced(text, DEBOUNCE_MS);
  const searching = text.length >= 2;

  const forum = useThreadSearch(searching ? serverQ : "", PER_GROUP + 1);
  const courses = useCourseSearch(searching ? serverQ : "");
  const { data: faqs = [] } = useFaqs();
  const { data: points } = useMapPoints();
  const extraPlaces = useMemo(() => pointPlaces(points ?? []), [points]);

  // Open again = a fresh search, the text selected so typing replaces it.
  useEffect(() => {
    if (!open) return;
    setActive(0);
    requestAnimationFrame(() => inputRef.current?.select());
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const groups = useMemo<Group[]>(() => {
    if (!searching) return [];
    const enc = encodeURIComponent(text);
    const out: Group[] = [];

    // While the debounce waits, results of the previous text stay (no flicker).
    const threads = forum.data ?? [];
    if (threads.length) {
      out.push({
        id: "forum",
        label: t("searchAllForum"),
        items: [
          ...threads.slice(0, PER_GROUP).map<Item>((th) => ({
            key: `t${th.id}`,
            to: `/forum/${th.id}`,
            icon: MessageSquare,
            title: highlight(th.title, words),
            sub: (
              <>
                {plural(th.answerCount, "replies")}
                {th.acceptedAnswerId ? (
                  <span className="inline-flex items-center gap-0.5 text-green-700">
                    · <CheckCircle2 className="h-3 w-3" aria-hidden />
                    {t("solved")}
                  </span>
                ) : null}
              </>
            ),
          })),
          ...(threads.length > PER_GROUP ? [{ key: "forum-more", to: `/forum?q=${enc}`, icon: ArrowRight, title: t("searchAllMore"), more: true }] : []),
        ],
      });
    }

    const faqHits = words.length ? faqs.filter((e) => faqMatches(e, words)) : [];
    if (faqHits.length) {
      out.push({
        id: "faq",
        label: t("searchAllFaq"),
        items: [
          ...faqHits.slice(0, PER_GROUP).map<Item>((e) => {
            const { question, answer } = faqText(e, locale);
            return { key: `f${e.id}`, to: `/faq#faq-${e.id}`, icon: HelpCircle, title: highlight(question, words), sub: answer };
          }),
          ...(faqHits.length > PER_GROUP ? [{ key: "faq-more", to: `/faq?q=${enc}`, icon: ArrowRight, title: t("searchAllMore"), more: true }] : []),
        ],
      });
    }

    const room = parseRoomCode(text);
    const places = searchPlaces(text, extraPlaces);
    const placeItems: Item[] = [];
    if (room) placeItems.push({ key: `r${room.code}`, to: `/navigation?q=${room.code}`, icon: MapPin, title: t("searchAllRoom").replace("{code}", room.code) });
    for (const p of places.slice(0, PER_GROUP)) {
      placeItems.push({ key: `p${p.code}`, to: `/navigation?place=${encodeURIComponent(p.code)}`, icon: PLACE_ICON[p.kind], title: highlight(p.name[locale] || p.name.en, words), sub: p.where[locale] || p.where.en });
    }
    if (placeItems.length) {
      if (places.length > PER_GROUP) placeItems.push({ key: "places-more", to: `/navigation?q=${enc}`, icon: ArrowRight, title: t("searchAllMore"), more: true });
      out.push({ id: "places", label: t("searchAllPlaces"), items: placeItems });
    }

    const courseList = courses.data ?? [];
    if (courseList.length) {
      out.push({
        id: "courses",
        label: t("searchAllCourses"),
        items: courseList.slice(0, PER_GROUP + 1).map<Item>((c) => ({
          key: `c${c.code}`,
          to: `/courses/${courseSlug(c.code)}`,
          icon: GraduationCap,
          title: (
            <>
              <span className="mr-1.5 font-mono text-xs text-label">{c.code}</span>
              {highlight(c.name, words)}
            </>
          ),
          sub: `${c.ects} ECTS`,
        })),
      });
    }

    // A room or course code goes first; otherwise answers before discussions.
    const order: GroupId[] = room
      ? ["places", "faq", "forum", "courses"]
      : COURSE_CODE.test(text)
        ? ["courses", "faq", "forum", "places"]
        : ["faq", "forum", "places", "courses"];
    return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }, [searching, text, words, forum.data, faqs, extraPlaces, courses.data, locale, t, plural]);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const loading = searching && (forum.isFetching || courses.isFetching || text !== serverQ);
  // A part that failed to load is said so (with Retry), never shown as "nothing found".
  const failed = searching && !loading && ((forum.isError && !forum.data) || (courses.isError && !courses.data));
  const nothing = searching && !loading && !failed && flat.length === 0;
  // Results can change under the highlight (an answer arrives): keep it on an existing row.
  const current = flat.length ? Math.min(active, flat.length - 1) : 0;

  useEffect(() => setActive(0), [text]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const go = (to: string) => {
    onClose();
    navigate(to, { viewTransition: true });
  };
  const askAi = () => {
    onClose();
    navigate("/chat", { state: { draftQuery: text }, viewTransition: true });
  };
  const askForum = () => {
    onClose();
    setForumDraft(text);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown" && flat.length) {
      e.preventDefault();
      setActive(() => (current + 1) % flat.length);
    } else if (e.key === "ArrowUp" && flat.length) {
      e.preventDefault();
      setActive(() => (current - 1 + flat.length) % flat.length);
    } else if (e.key === "Enter" && e.target === inputRef.current) {
      e.preventDefault();
      const item = flat[current];
      if (item) go(item.to);
    }
  };

  let index = 0;
  const optionId = (i: number) => `${listId}-o${i}`;

  return (
    <>
      {open
        ? createPortal(
            <div className="fixed inset-0 z-[80] flex justify-center bg-brand/30 dark:bg-black/60 md:items-start md:p-4 md:pt-[10vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
              <div
                ref={boxRef}
                data-global-search
                role="dialog"
                aria-modal="true"
                aria-label={t("searchAllTitle")}
                onKeyDown={onKeyDown}
                className="flex h-dvh w-full flex-col overflow-hidden bg-surface shadow-2xl md:h-auto md:max-h-[75vh] md:max-w-2xl md:rounded-2xl md:border md:border-border/60"
              >
                <div className="flex items-center gap-2 border-b border-border/60 px-3 pt-[env(safe-area-inset-top)] md:px-4">
                  <Search className="h-5 w-5 shrink-0 text-label" aria-hidden />
                  <input
                    ref={inputRef}
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder={t("searchAllPlaceholder")}
                    aria-label={t("searchAllTitle")}
                    role="combobox"
                    aria-expanded={flat.length > 0}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={flat.length ? optionId(current) : undefined}
                    enterKeyHint="search"
                    autoComplete="off"
                    spellCheck={false}
                    className="h-14 min-w-0 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-placeholder"
                  />
                  {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-label motion-reduce:animate-none" aria-hidden /> : null}
                  {q ? (
                    <button type="button" onClick={() => { setQ(""); inputRef.current?.focus(); }} aria-label={t("faqClearSearch")} className="tap relative rounded-lg p-1.5 text-label hover:text-primary">
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  ) : null}
                  <button type="button" onClick={onClose} className="tap relative rounded-lg px-1.5 py-1 text-sm font-semibold text-label hover:text-primary md:hidden">
                    {t("cancel")}
                  </button>
                  <kbd className="hidden rounded-md border border-border/70 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-label md:block">Esc</kbd>
                </div>

                <div ref={listRef} id={listId} role="listbox" aria-label={t("searchAllTitle")} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
                  {!searching ? (
                    <div className="px-4 py-5">
                      <p className="text-sm text-label">{t("searchAllHint")}</p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-label">{t("searchAllTry")}</span>
                        {(EXAMPLES[locale] ?? EXAMPLES.en).map((ex) => (
                          <button
                            key={ex}
                            type="button"
                            onClick={() => { setQ(ex); inputRef.current?.focus(); }}
                            className="tap relative rounded-full bg-background-2 px-3 py-1 text-sm font-medium text-primary hover:bg-border/40"
                          >
                            {ex}
                          </button>
                        ))}
                      </div>
                      <p className="mt-4 hidden text-xs text-label md:block">
                        <kbd className="rounded border border-border/70 px-1 font-sans">{SEARCH_SHORTCUT}</kbd> — {t("searchAllTitle").toLowerCase()}
                      </p>
                    </div>
                  ) : null}

                  {groups.map((g) => (
                    <div key={g.id} role="group" aria-label={g.label} className="pb-1">
                      <p className="px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wide text-label">{g.label}</p>
                      {g.items.map((item) => {
                        const i = index++;
                        const Icon = item.icon;
                        const selected = i === current;
                        return (
                          <a
                            key={item.key}
                            id={optionId(i)}
                            data-index={i}
                            role="option"
                            aria-selected={selected}
                            href={item.to}
                            tabIndex={-1}
                            onMouseMove={() => active !== i && setActive(i)}
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                              e.preventDefault();
                              go(item.to);
                            }}
                            className={cn(
                              "flex min-h-11 items-center gap-3 px-4 py-2 text-sm",
                              selected ? "bg-background-2" : "",
                              item.more && "font-semibold text-brand dark:text-primary",
                            )}
                          >
                            {item.more ? (
                              <span className="flex w-8 shrink-0 justify-center">
                                <Icon className="h-4 w-4" aria-hidden />
                              </span>
                            ) : (
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-background-2 text-label">
                                <Icon className="h-4 w-4" aria-hidden />
                              </span>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className={cn("block truncate", !item.more && "font-semibold text-primary")}>{item.title}</span>
                              {item.sub ? <span className="flex items-center gap-1 truncate text-xs text-label">{item.sub}</span> : null}
                            </span>
                            {selected ? <CornerDownLeft className="hidden h-4 w-4 shrink-0 text-label md:block" aria-hidden /> : null}
                          </a>
                        );
                      })}
                    </div>
                  ))}

                  {failed ? (
                    <div className="px-4 pt-3">
                      <LoadError onRetry={() => { void forum.refetch(); void courses.refetch(); }} retrying={forum.isFetching || courses.isFetching} />
                    </div>
                  ) : null}
                  {nothing ? <p className="px-4 pb-1 pt-5 text-sm text-label">{t("searchAllNothing").replace("{q}", text)}</p> : null}
                </div>

                {searching ? (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-3 py-2.5 md:flex-nowrap pb-[max(0.625rem,env(safe-area-inset-bottom))] md:px-4">
                    <span className="mr-auto hidden items-center gap-3 text-xs text-label md:flex">
                      <span>
                        <kbd className="rounded border border-border/70 px-1 font-sans">↑↓</kbd> {t("searchAllKeysMove")}
                      </span>
                      <span>
                        <kbd className="rounded border border-border/70 px-1 font-sans">Enter</kbd> {t("searchAllKeysOpen")}
                      </span>
                    </span>
                    <Button size="sm" variant={nothing ? "primary" : "secondary"} onClick={askAi} className="flex-1 md:flex-none">
                      <Sparkles className="h-4 w-4" />
                      <span className="sm:hidden">{t("searchAllAskAiShort")}</span>
                      <span className="hidden sm:inline">{t("searchAskAi")}</span>
                    </Button>
                    <Button size="sm" variant="secondary" onClick={askForum} className="flex-1 md:flex-none">
                      <MessageSquarePlus className="h-4 w-4" />
                      <span className="sm:hidden">{t("searchAllAskForumShort")}</span>
                      <span className="hidden sm:inline">{t("searchAskForum")}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
      <CreateThreadDialog open={forumDraft !== null} onClose={() => setForumDraft(null)} initialTitle={forumDraft ?? ""} />
    </>
  );
}
