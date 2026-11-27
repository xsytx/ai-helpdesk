import { faqText } from "@/entities/faq";
import { useFaqs } from "@/features/faq/api";
import { useLocale } from "@/i18n/LocaleContext";
import { Card } from "@/shared/ui/Card";
import { SkeletonList } from "@/shared/ui/Skeleton";
import { ArrowRight, BookOpen, ChevronRight, Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

const SHOWN = 3;

/**
 * Home page: a short way into the FAQ near the top (on phones the full list
 * used to be at the very bottom). A search box that opens /faq?q=, the first
 * questions (pinned ones first) linking to their answer, and "All questions".
 */
export function FaqShortcut() {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const query = useFaqs();
  const entries = query.data ?? [];
  // Hidden when the FAQ is empty or didn't load: the FAQ page itself says why.
  if (!query.isLoading && entries.length === 0) return null;
  const top = [...entries].sort((a, b) => Number(b.pinned) - Number(a.pinned)).slice(0, SHOWN);

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = q.trim();
    navigate(text ? `/faq?q=${encodeURIComponent(text)}` : "/faq", { viewTransition: true });
  }

  return (
    <Card>
      <h2 className="flex items-center gap-2 text-lg font-bold text-primary">
        <BookOpen className="h-5 w-5 text-label" aria-hidden />
        {t("faqTitle")}
      </h2>
      <form onSubmit={submit} className="mt-3 flex items-center gap-2 rounded-2xl border border-border bg-surface px-3 focus-within:border-brand" role="search">
        <Search className="h-4 w-4 shrink-0 text-label" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={100}
          placeholder={t("faqSearchPlaceholder")}
          aria-label={t("faqSearchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent py-2.5 text-sm text-primary outline-none placeholder:text-placeholder [&::-webkit-search-cancel-button]:hidden"
        />
        <button type="submit" aria-label={t("faqSearch")} className="tap relative rounded-lg p-1 text-label hover:text-primary">
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>
      {query.isLoading ? (
        <SkeletonList rows={SHOWN} className="mt-3" />
      ) : (
        <ul className="mt-3 divide-y divide-border/50">
          {top.map((entry) => (
            <li key={entry.id}>
              <Link
                viewTransition
                to={`/faq#faq-${encodeURIComponent(entry.id)}`}
                className="flex min-h-11 items-center justify-between gap-2 py-2 text-sm font-medium text-primary hover:text-primary-light"
              >
                <span>{faqText(entry, locale).question}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-label" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link viewTransition to="/faq" className="tap relative mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary-light hover:underline">
        {t("faqAllQuestions")}
        <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
    </Card>
  );
}
