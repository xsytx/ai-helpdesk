import { LoadError } from "@/shared/ui/LoadError";
import { FAQ_CATEGORIES, faqText, type FaqCategory, type FaqEntry } from "@/entities/faq";
import { useFaqs } from "@/features/faq/api";
import { FAQ_CATEGORY_KEY } from "@/features/faq/categories";
import { useLocale } from "@/i18n/LocaleContext";
import { copyText } from "@/shared/lib/clipboard";
import { cn } from "@/shared/lib/cn";
import { highlight, searchWords } from "@/shared/lib/highlight";
import { flash } from "@/shared/lib/motion";
import { Button } from "@/shared/ui/Button";
import { Card } from "@/shared/ui/Card";
import { SkeletonList } from "@/shared/ui/Skeleton";
import { Check, ChevronDown, Link2, MessageSquarePlus, Search, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";

/** Every typed word starts a word of the entry, in any of its three languages. */
export function faqMatches(entry: FaqEntry, words: string[]): boolean {
  if (words.length === 0) return true;
  const text = [entry.question.en, entry.question.kz, entry.question.ru, entry.answer.en, entry.answer.kz, entry.answer.ru]
    .join(" ")
    .toLowerCase();
  const textWords = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.every((w) => textWords.some((tw) => tw.startsWith(w)));
}

/** Questions first: an entry whose question matches ranks above one that matches only in its answer. */
function questionMatches(entry: FaqEntry, words: string[]): boolean {
  const q = [entry.question.en, entry.question.kz, entry.question.ru].join(" ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.every((w) => q.some((tw) => tw.startsWith(w)));
}

/**
 * The FAQ page: search (?q=, any of the three languages), category chips
 * (?cat=), and a link to each entry (#faq-<id> opens it and scrolls there).
 */
export function FaqPanel() {
  const { t } = useLocale();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const cat = (FAQ_CATEGORIES as readonly string[]).includes(params.get("cat") ?? "") ? (params.get("cat") as FaqCategory) : null;
  const linkedId = location.hash.startsWith("#faq-") ? decodeURIComponent(location.hash.slice(5)) : null;
  const [openId, setOpenId] = useState<string | null>(linkedId);
  const query = useFaqs();
  const entries = useMemo(() => query.data ?? [], [query.data]);
  const words = useMemo(() => searchWords(q), [q]);

  const setParam = (key: "q" | "cat", value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, preventScrollReset: true });
  };

  const found = useMemo(() => {
    const hits = entries.filter((e) => faqMatches(e, words));
    return words.length ? [...hits].sort((a, b) => Number(questionMatches(b, words)) - Number(questionMatches(a, words))) : hits;
  }, [entries, words]);
  const categories = FAQ_CATEGORIES.filter((c) => found.some((e) => e.category === c));
  const shown = cat ? found.filter((e) => e.category === cat) : found;
  // Grouped by category while browsing; one ranked list while searching or filtered.
  const grouped = !words.length && !cat && categories.length > 1;

  // Opened from a link to one entry: open it, scroll there, blink.
  useEffect(() => {
    if (!linkedId || !query.data) return;
    setOpenId(linkedId);
    const timer = setTimeout(() => {
      const el = document.getElementById(`faq-${linkedId}`);
      el?.scrollIntoView({ block: "center" });
      flash(el?.querySelector("button") ?? null);
    }, 50);
    return () => clearTimeout(timer);
  }, [linkedId, query.data]);

  const list = (items: FaqEntry[]) => (
    <ul className="space-y-2">
      {items.map((entry) => (
        <FaqItem
          key={entry.id}
          entry={entry}
          words={words}
          open={openId === entry.id}
          onToggle={() => setOpenId(openId === entry.id ? null : entry.id)}
        />
      ))}
    </ul>
  );

  return (
    <Card>
      <h1 className="text-2xl font-bold text-primary">{t("faqTitle")}</h1>
      <p className="mt-1 text-sm text-label">{t("faqSubtitle")}</p>

      <div className="mt-4 flex items-center gap-2 rounded-2xl border border-border bg-surface px-3 focus-within:border-brand">
        <Search className="h-5 w-5 shrink-0 text-label" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setParam("q", e.target.value)}
          maxLength={100}
          placeholder={t("faqSearchPlaceholder")}
          aria-label={t("faqSearchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent py-2.5 text-base text-primary outline-none placeholder:text-placeholder [&::-webkit-search-cancel-button]:hidden"
        />
        {q ? (
          <button
            type="button"
            onClick={() => setParam("q", null)}
            aria-label={t("faqClearSearch")}
            className="tap relative rounded-lg p-1 text-label hover:text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {categories.length > 1 ? (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("faqCategoryLabel")}>
          <CategoryChip active={!cat} onClick={() => setParam("cat", null)} label={t("faqAllCategories")} count={found.length} />
          {categories.map((c) => (
            <CategoryChip
              key={c}
              active={cat === c}
              onClick={() => setParam("cat", cat === c ? null : c)}
              label={t(FAQ_CATEGORY_KEY[c])}
              count={found.filter((e) => e.category === c).length}
            />
          ))}
        </div>
      ) : null}

      <div className="mt-5 space-y-5" aria-live="polite" aria-busy={query.isLoading}>
        {query.isLoading ? (
          <SkeletonList rows={4} />
        ) : query.isError && !query.data ? (
          <LoadError message={t("faqLoadFailed")} onRetry={() => void query.refetch()} retrying={query.isFetching} />
        ) : shown.length === 0 ? (
          <div className="rounded-2xl bg-background-2/60 px-4 py-5 text-center">
            <p className="text-sm text-primary">{q ? t("faqNoMatch").replace("{q}", q.trim()) : t("faqEmpty")}</p>
            {q ? (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => navigate("/chat", { viewTransition: true, state: { initialQuery: q.trim() } })}>
                  <Sparkles className="h-4 w-4" aria-hidden />
                  {t("searchAskAi")}
                </Button>
                <Button size="sm" variant="secondary" asChild>
                  <Link viewTransition to={`/forum?q=${encodeURIComponent(q.trim())}`}>
                    <MessageSquarePlus className="h-4 w-4" aria-hidden />
                    {t("searchAskForum")}
                  </Link>
                </Button>
              </div>
            ) : null}
          </div>
        ) : grouped ? (
          categories.map((c) => (
            <section key={c} aria-label={t(FAQ_CATEGORY_KEY[c])}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-label">{t(FAQ_CATEGORY_KEY[c])}</h2>
              {list(shown.filter((e) => e.category === c))}
            </section>
          ))
        ) : (
          list(shown)
        )}
      </div>
    </Card>
  );
}

function CategoryChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "tap relative inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
        active ? "border-brand bg-brand text-white" : "border-border bg-surface text-primary hover:bg-background-2",
      )}
    >
      {label}
      <span className={cn("text-xs", active ? "text-white/80" : "text-label")}>{count}</span>
    </button>
  );
}

function FaqItem({ entry, words, open, onToggle }: { entry: FaqEntry; words: string[]; open: boolean; onToggle: () => void }) {
  const { locale, t } = useLocale();
  const { question, answer } = faqText(entry, locale);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copyLink() {
    const url = `${window.location.origin}/faq#faq-${encodeURIComponent(entry.id)}`;
    if (await copyText(url)) {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <li id={`faq-${entry.id}`} className="scroll-mt-24">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          "flex w-full items-start justify-between gap-2 rounded-xl border border-border/80 bg-surface px-3 py-3 text-left text-sm font-medium text-primary transition-colors hover:bg-background-2",
          open && "rounded-b-none border-b-0 bg-background-2",
        )}
      >
        <span>{highlight(question, words)}</span>
        <ChevronDown
          className={cn("mt-0.5 h-4 w-4 shrink-0 text-label transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open ? (
        <div className="rounded-b-xl border border-t-0 border-border/80 bg-background-2/50 px-3 py-3">
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-primary/90">{highlight(answer, words)}</p>
          <button
            type="button"
            onClick={() => void copyLink()}
            className="tap relative mt-2 inline-flex items-center gap-1 rounded-lg px-1 py-0.5 text-xs font-semibold text-label hover:text-primary"
            aria-live="polite"
          >
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Link2 className="h-3.5 w-3.5" aria-hidden />}
            {t(copied ? "faqLinkCopied" : "faqCopyLink")}
          </button>
        </div>
      ) : null}
    </li>
  );
}
