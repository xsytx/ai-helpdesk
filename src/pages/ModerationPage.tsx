import { ReviewsAdminSection } from "@/features/courses/components/ReviewsAdminSection";
import { useAdminReviews } from "@/features/courses/api";
import { CoursesAdminSection } from "@/features/courses/components/CoursesAdminSection";
import { RestrictionsSection } from "@/features/moderation/components/Restrictions";
import { useAuth } from "@/app/AuthContext";
import {
  isStaffRole,
  useModerationQueue,
  usePendingModerationCount,
  useReviewModerationItem,
  type ModerationItem,
  type QueueDateRange,
  type QueueSort,
  type QueueStatus,
} from "@/features/moderation/api";
import { useCategoryLabel } from "@/features/moderation/components/ModerationNoticeCard";
import { FaqEditor } from "@/features/faq/components/FaqEditor";
import { ChatInsightsSection } from "@/features/chat/components/ChatInsightsSection";
import { DashboardSection } from "@/features/admin/components/DashboardSection";
import { ReportsSection } from "@/features/moderation/components/ReportsSection";
import { LocationReportsSection } from "@/features/locations/components/LocationReportsSection";
import { MapEditorSection } from "@/features/locations/components/MapEditorSection";
import { useLocationReports } from "@/features/locations/api";
import { useReports } from "@/features/moderation/reports";
import type { FaqDraft } from "@/features/faq/api";
import { useLocale } from "@/i18n/LocaleContext";
import { cn } from "@/shared/lib/cn";
import { getErrorMessage } from "@/shared/api/client";
import { Button } from "@/shared/ui/Button";
import { Card } from "@/shared/ui/Card";
import { useEffect, useRef, useState } from "react";
import { Mascot } from "@/shared/ui/Mascot";
import { SkeletonList } from "@/shared/ui/Skeleton";
import { SlidersHorizontal } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { usePageTitle } from "@/shared/lib/pageTitle";

const TABS: {
  status: QueueStatus;
  key: "moderationPending" | "moderationApproved" | "moderationRejected" | "moderationAll";
}[] = [
  { status: "pending", key: "moderationPending" },
  { status: "approved", key: "moderationApproved" },
  { status: "rejected", key: "moderationRejected" },
  { status: "all", key: "moderationAll" },
];

function ModerationCard({ item }: { item: ModerationItem }) {
  const { t } = useLocale();
  const categoryLabel = useCategoryLabel();
  const review = useReviewModerationItem();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const blocked = item.decision === "block";

  async function decide(action: "approve" | "reject") {
    setError(undefined);
    try {
      await review.mutateAsync({ id: item.id, action, note });
    } catch (err) {
      setError(getErrorMessage(err) ?? t("moderationActionFailed"));
    }
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={cn(
            "rounded-full px-2.5 py-1 font-semibold",
            blocked ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800",
          )}
        >
          {blocked ? t("moderationAiBlock") : t("moderationAiReview")}
        </span>
        {item.categories.map((c) => (
          <span key={c} className="rounded-full bg-background-2 px-2.5 py-1 font-medium text-primary">
            {categoryLabel(c)}
          </span>
        ))}
        <span className="rounded-full bg-background-2 px-2.5 py-1 font-medium text-primary">
          {item.kind === "thread" ? t("moderationQuestion") : t("moderationAnswer")}
        </span>
        <span className="ml-auto text-label">
          {item.authorName} · {new Date(item.createdAt).toLocaleString()}
        </span>
      </div>

      <p className="text-xs text-label">
        {item.hiddenAfterPublish ? t("moderationWasPublished") : t("moderationStoppedBefore")}
        {item.reason === "moderation_unavailable" ? ` · ${t("moderationAiUnavailable")}` : ""}
      </p>

      {item.kind === "comment" && item.threadId ? (
        <p className="text-xs text-label">
          {t("moderationInThread")}:{" "}
          <Link to={`/forum/${item.threadId}`} className="font-medium text-primary underline-offset-2 hover:underline">
            {item.threadTitle || `#${item.threadId}`}
          </Link>
        </p>
      ) : null}

      <div className="space-y-1 text-sm text-primary">
        {item.title ? <p className="font-semibold">{item.title}</p> : null}
        <p className="whitespace-pre-wrap break-words">{item.body}</p>
      </div>

      {item.status === "pending" ? (
        <div className="space-y-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder={t("moderationNotePlaceholder")}
            aria-label={t("moderationNotePlaceholder")}
            className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-primary placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
          />
          {error ? (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" disabled={review.isPending} onClick={() => void decide("approve")}>
              {t("moderationApprove")}
            </Button>
            <Button size="sm" variant="secondary" disabled={review.isPending} onClick={() => void decide("reject")}>
              {t("moderationReject")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1 text-xs text-label">
          <p>
            {t("moderationReviewedBy")}: {item.reviewerName ?? "—"}
            {item.reviewedAt ? ` · ${new Date(item.reviewedAt).toLocaleString()}` : ""}
          </p>
          {item.adminNote ? <p className="whitespace-pre-wrap">“{item.adminNote}”</p> : null}
          {item.publishedThreadId ? (
            <Link
              to={`/forum/${item.publishedThreadId}`}
              className="font-medium text-primary underline-offset-2 hover:underline"
            >
              {t("moderationViewPublished")}
            </Link>
          ) : item.status === "approved" && item.threadId ? (
            <Link
              to={`/forum/${item.threadId}`}
              className="font-medium text-primary underline-offset-2 hover:underline"
            >
              {t("moderationViewPublished")}
            </Link>
          ) : null}
        </div>
      )}
    </Card>
  );
}

const SECTIONS = [
  { id: "dashboard", key: "adminSectionDashboard" },
  { id: "moderation", key: "adminSectionModeration" },
  { id: "reports", key: "adminSectionReports" },
  { id: "faq", key: "adminSectionFaq" },
  { id: "chat", key: "adminSectionChat" },
  { id: "restrictions", key: "adminSectionRestrictions" },
  { id: "map-reports", key: "adminSectionMapReports" },
  { id: "map-editor", key: "adminSectionMapEditor" },
  { id: "courses", key: "adminSectionCourses" },
  { id: "reviews", key: "adminSectionReviews" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

/** The admin panel: dashboard (default), moderation queue (?section=moderation), FAQ editor (?section=faq), AI chat questions (?section=chat)… */
export function ModerationPage() {
  const { user } = useAuth();
  const { t } = useLocale();
  usePageTitle(t("adminPanel"));
  const [params, setParams] = useSearchParams();
  const section: SectionId = SECTIONS.find((x) => x.id === params.get("section"))?.id ?? "dashboard";
  const [faqDraft, setFaqDraft] = useState<FaqDraft>();
  const openSection = (id: SectionId) => setParams(id === "dashboard" ? {} : { section: id }, { replace: true });
  const pending = usePendingModerationCount().data ?? 0;
  const openReports = useReports("open", isStaffRole(user?.role)).data?.total ?? 0;
  const openMapReports = useLocationReports("open", isStaffRole(user?.role)).data?.length ?? 0;
  const reviewsToCheck = useAdminReviews(isStaffRole(user?.role)).data?.length ?? 0;
  // Phones: the tabs scroll sideways; the open one is kept in view, and a fade
  // on the right edge shows there are more until the end is reached.
  const navRef = useRef<HTMLElement>(null);
  const [moreRight, setMoreRight] = useState(false);
  const checkMore = () => {
    const nav = navRef.current;
    if (nav) setMoreRight(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4);
  };
  useEffect(() => {
    const nav = navRef.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && tab && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
    }
    checkMore();
  }, [section]);
  const badge = (id: SectionId) =>
    id === "moderation" ? pending : id === "reports" ? openReports : id === "map-reports" || id === "map-editor" ? openMapReports : id === "reviews" ? reviewsToCheck : 0;

  if (!isStaffRole(user?.role)) {
    return <p className="mx-auto max-w-3xl text-sm text-label">{t("moderationNoAccess")}</p>;
  }

  return (
    <div className={cn("mx-auto space-y-4", section === "map-editor" ? "max-w-6xl" : section === "dashboard" ? "max-w-5xl" : "max-w-3xl")}>
      <h1 className="text-xl font-bold text-primary">{t("adminPanel")}</h1>
      <div className="relative">
      <nav
        ref={navRef}
        onScroll={checkMore}
        className="relative flex gap-1 overflow-x-auto border-b border-border/60 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible [&::-webkit-scrollbar]:hidden"
        aria-label={t("adminPanel")}
      >
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-current={section === s.id ? "page" : undefined}
            onClick={() => openSection(s.id)}
            className={cn(
              "-mb-px inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold transition-colors",
              section === s.id ? "border-primary text-primary" : "border-transparent text-label hover:text-primary",
            )}
          >
            {t(s.key)}
            {badge(s.id) > 0 ? (
              <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white">{badge(s.id)}</span>
            ) : null}
          </button>
        ))}
      </nav>
      {moreRight ? (
        <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-page to-transparent sm:hidden" aria-hidden />
      ) : null}
      </div>
      {section === "faq" ? (
        <FaqEditor initialDraft={faqDraft} onDraftUsed={() => setFaqDraft(undefined)} />
      ) : section === "reports" ? (
        <ReportsSection />
      ) : section === "map-reports" ? (
        <LocationReportsSection />
      ) : section === "map-editor" ? (
        <MapEditorSection />
      ) : section === "reviews" ? (
        <ReviewsAdminSection />
      ) : section === "courses" ? (
        <CoursesAdminSection />
      ) : section === "restrictions" ? (
        <RestrictionsSection />
      ) : section === "dashboard" ? (
        <DashboardSection
          onMakeFaq={(draft) => {
            setFaqDraft(draft);
            openSection("faq");
          }}
          onOpenSection={openSection}
        />
      ) : section === "chat" ? (
        <ChatInsightsSection
          onMakeFaq={(draft) => {
            setFaqDraft(draft);
            openSection("faq");
          }}
        />
      ) : (
        <ModerationSection />
      )}
    </div>
  );
}

function ModerationSection() {
  const { t } = useLocale();
  const [status, setStatus] = useState<QueueStatus>("pending");
  const [range, setRange] = useState<QueueDateRange>({});
  const [sort, setSort] = useState<QueueSort>("new");
  const queue = useModerationQueue(status, range, sort);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const datesSet = Boolean(range.from || range.to);

  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-label">{t("moderationTitle")}</h2>
      {/* Phones: the statuses in one line that scrolls sideways; dates and order behind "Filters". */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.status}
            type="button"
            role="tab"
            aria-selected={status === tab.status}
            onClick={() => setStatus(tab.status)}
            className={cn(
              "shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors",
              status === tab.status ? "bg-brand text-white" : "bg-surface text-primary hover:bg-background-2",
            )}
          >
            {t(tab.key)}
            {tab.status === "pending" && queue.data ? ` (${queue.data.pending})` : ""}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setFiltersOpen((v) => !v)}
        aria-expanded={filtersOpen}
        className="tap relative inline-flex items-center gap-1.5 rounded-lg text-sm font-semibold text-primary sm:hidden"
      >
        <SlidersHorizontal className="h-4 w-4" aria-hidden />
        {t("moderationFilters")}
        {datesSet ? <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden /> : null}
      </button>
      <div className={cn("flex-wrap items-end gap-3 text-sm sm:flex", filtersOpen ? "flex" : "hidden")}>
        {(["from", "to"] as const).map((key) => (
          <label key={key} className="flex flex-col gap-1 text-xs font-medium text-label">
            {key === "from" ? t("moderationFrom") : t("moderationTo")}
            <input
              type="date"
              value={range[key] ?? ""}
              onChange={(e) => setRange((r) => ({ ...r, [key]: e.target.value || undefined }))}
              className="h-9 rounded-xl border border-border bg-surface px-3 text-sm text-primary focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
            />
          </label>
        ))}
        <div className="ml-auto flex rounded-lg bg-background-2 p-0.5 text-xs font-semibold" role="group" aria-label={t("moderationSortLabel")}>
          {(["new", "old"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={sort === value}
              onClick={() => setSort(value)}
              className={cn(
                "tap relative rounded-md px-3 py-1.5",
                sort === value ? "bg-surface text-primary shadow-sm" : "text-label hover:text-primary",
              )}
            >
              {value === "new" ? t("moderationSortNew") : t("moderationSortOld")}
            </button>
          ))}
        </div>
        {range.from || range.to ? (
          <Button size="sm" variant="ghost" onClick={() => setRange({})}>
            {t("moderationClearDates")}
          </Button>
        ) : null}
      </div>

      {queue.isLoading ? <SkeletonList rows={2} /> : null}
      {queue.isError ? <p className="text-sm text-red-600">{t("moderationLoadFailed")}</p> : null}
      {queue.data && queue.data.items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border py-8 text-center">
          <Mascot mood={status === "pending" ? "happy" : "idle"} size="sm" />
          <p className="text-sm font-medium text-label">{t(status === "pending" ? "moderationAllChecked" : "moderationEmpty")}</p>
        </div>
      ) : null}
      <div className="space-y-3">
        {queue.data?.items.map((item) => <ModerationCard key={item.id} item={item} />)}
      </div>
    </div>
  );
}
