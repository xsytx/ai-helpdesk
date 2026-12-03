import { LoadError } from "@/shared/ui/LoadError";
import { CreateThreadDialog } from "@/features/forum/components/CreateThreadDialog";
import { FaqSearchMatches, SearchHelp } from "@/features/forum/components/SearchExtras";
import { TagChip } from "@/features/forum/components/TagInput";
import { FORUM_TAGS } from "@/features/forum/tags";
import { searchWords } from "@/shared/lib/highlight";
import { ThreadList } from "@/features/forum/components/ThreadList";
import { ThreadSortToggle } from "@/features/forum/components/ThreadSortToggle";
import { useThreads, useTrendingTags } from "@/features/forum/api";
import { useLocale } from "@/i18n/LocaleContext";
import type { ThreadSort } from "@/entities/forum";
import { Button } from "@/shared/ui/Button";
import { Card } from "@/shared/ui/Card";
import { PageSkeleton } from "@/shared/ui/Skeleton";
import { Plus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

const SEARCH_DELAY_MS = 300;

/** The address for a search or a set of topics (?tags=dorm,food). */
function listParams(q: string, tags: string[]): Record<string, string> {
  if (q) return { q };
  return tags.length ? { tags: tags.join(",") } : {};
}

export function ForumPage() {
  const { t } = useLocale();
  usePageTitle(t("forum"));
  const [createOpen, setCreateOpen] = useState(false);
  // Search and topics live in the address (/forum?q=… or /forum?tags=dorm,food),
  // so tag links work and "back" returns to the same list. ?tag= is the old form.
  const [params, setParams] = useSearchParams();
  // ?sort=unanswered opens on the questions without an answer (the admin dashboard links there).
  const [sort, setSort] = useState<ThreadSort>(() => (params.get("sort") === "unanswered" ? "unanswered" : "top"));
  const q = params.get("q")?.trim() ?? "";
  const tags = (params.get("tags") ?? params.get("tag") ?? "")
    .split(",")
    .filter((x): x is string => (FORUM_TAGS as readonly string[]).includes(x));
  const tagsKey = tags.join(",");
  const [input, setInput] = useState(q);
  const threadsQuery = useThreads(sort, { q, tags: q ? undefined : tags });
  const { data: threads = [], isLoading, isError, isPlaceholderData } = threadsQuery;
  const trending = useTrendingTags().data ?? [];
  const uses = new Map(trending.map((x) => [x.name, x.count]));
  const tagsByUse = [...FORUM_TAGS].sort((a, b) => (uses.get(b) ?? 0) - (uses.get(a) ?? 0));
  const words = searchWords(q);

  // Follow address changes (a tag link, back/forward) in the search box.
  useEffect(() => setInput(q), [q]);

  // Typing updates the address after a short pause.
  useEffect(() => {
    const next = input.trim();
    if (next === q) return;
    const timer = window.setTimeout(() => {
      setParams(listParams(next, tagsKey ? tagsKey.split(",") : []), { replace: true });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [input, q, tagsKey, setParams]);

  const toggleTag = (name: string) =>
    setParams(listParams("", tags.includes(name) ? tags.filter((x) => x !== name) : [...tags, name]), { replace: true });

  const filtered = Boolean(q || tags.length);
  const emptyText = q
    ? t("forumSearchEmpty").replace("{q}", q)
    : tags.length
      ? t("forumTagEmpty")
      : sort === "unanswered"
        ? t("forumAllAnswered")
        : t("noThreadsYet");

  return (
    <div className="mx-auto max-w-3xl">
      {/* Phones: narrower sides, so the questions get the width. */}
      <Card className="max-sm:px-3">
        {/* Phones: title + "New question", the search, then sort and topics in one line each,
            so the questions start on the first screen. */}
        <div className="mb-3 flex items-center justify-between gap-3 sm:mb-4">
          <h1 className="text-xl font-bold text-primary">{t("discussionForum")}</h1>
          <div className="flex items-center gap-2">
            {!q ? <ThreadSortToggle sort={sort} onSortChange={setSort} withUnanswered className="max-sm:hidden" /> : null}
            <Button size="sm" onClick={() => setCreateOpen(true)} className="shrink-0">
              <Plus className="h-4 w-4" />
              {t("newQuestion")}
            </Button>
          </div>
        </div>

        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-label" aria-hidden />
          <input
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("forumSearchPlaceholder")}
            aria-label={t("forumSearchPlaceholder")}
            maxLength={200}
            className="h-11 w-full rounded-xl border border-border bg-surface pl-9 pr-9 text-sm text-primary placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 [&::-webkit-search-cancel-button]:hidden"
          />
          {input ? (
            <button
              type="button"
              onClick={() => {
                setInput("");
                setParams(listParams("", tags), { replace: true });
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-label hover:bg-background-2 hover:text-primary"
              aria-label={t("forumClearFilter")}
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {!q ? <ThreadSortToggle sort={sort} onSortChange={setSort} withUnanswered className="mb-3 sm:hidden" /> : null}
        {!q ? (
          // Every tag as a filter, the most used first; several = any of them.
          // Phones: one line that scrolls sideways instead of five rows of chips.
          <div className="-mx-3 mb-3 flex items-center gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:mb-4 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&::-webkit-scrollbar]:hidden">
            <span className="mr-1 shrink-0 text-xs font-semibold uppercase tracking-wide text-label max-sm:hidden">{t("forumPopularTags")}</span>
            {tagsByUse.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={tags.includes(name)}
                onClick={() => toggleTag(name)}
                className="tap relative shrink-0 whitespace-nowrap hover:opacity-80"
              >
                <TagChip tag={name} active={tags.includes(name)} />
              </button>
            ))}
            {tags.length ? (
              <button
                type="button"
                onClick={() => setParams({}, { replace: true })}
                className="tap relative inline-flex shrink-0 items-center whitespace-nowrap gap-0.5 rounded-lg px-1.5 py-0.5 text-xs font-medium text-label hover:text-primary"
              >
                <X className="h-3 w-3" />
                {t("forumClearFilter")}
              </button>
            ) : null}
          </div>
        ) : null}

        {q ? <FaqSearchMatches words={words} /> : null}

        {isLoading ? (
          <PageSkeleton title={false} className="py-2" />
        ) : isError ? (
          <LoadError
            message={t("forumLoadFailed")}
            onRetry={() => void threadsQuery.refetch()}
            retrying={threadsQuery.isFetching}
          />
        ) : threads.length === 0 ? (
          <div className="py-4 text-center">
            <p className="text-sm text-label">{emptyText}</p>
            {!filtered && sort !== "unanswered" ? (
              <Button className="mt-4" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                {t("newQuestion")}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className={isPlaceholderData ? "opacity-70 transition-opacity" : undefined}>
            <ThreadList threads={threads} highlightWords={words} />
          </div>
        )}
        {q && !isLoading ? <SearchHelp q={q} onAskForum={() => setCreateOpen(true)} /> : null}
      </Card>
      <CreateThreadDialog open={createOpen} onClose={() => setCreateOpen(false)} initialTitle={q} />
    </div>
  );
}
