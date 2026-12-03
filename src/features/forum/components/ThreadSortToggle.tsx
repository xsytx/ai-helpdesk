import { useLocale } from "@/i18n/LocaleContext";
import type { ThreadSort } from "@/entities/forum";
import { cn } from "@/shared/lib/cn";
import type { ReactNode } from "react";

export function ThreadSortToggle({
  sort,
  onSortChange,
  withUnanswered = false,
  className,
}: {
  className?: string;
  sort: ThreadSort;
  onSortChange: (sort: ThreadSort) => void;
  /** Also offer "Unanswered" (the forum page; not the short list on the home page). */
  withUnanswered?: boolean;
}) {
  const { t } = useLocale();
  return (
    <div className={cn("flex w-fit rounded-lg bg-background-2 p-0.5 text-xs font-semibold", className)} role="group" aria-label={t("sortLabel")}>
      <SortButton active={sort === "top"} onClick={() => onSortChange("top")}>
        {t("top")}
      </SortButton>
      <SortButton active={sort === "newest"} onClick={() => onSortChange("newest")}>
        {t("newest")}
      </SortButton>
      {withUnanswered ? (
        <SortButton active={sort === "unanswered"} onClick={() => onSortChange("unanswered")}>
          {t("unanswered")}
        </SortButton>
      ) : null}
    </div>
  );
}

function SortButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        active
          ? "tap relative rounded-md bg-surface px-3 py-1.5 text-primary shadow-sm"
          : "tap relative rounded-md px-3 py-1.5 text-label hover:text-primary"
      }
    >
      {children}
    </button>
  );
}
