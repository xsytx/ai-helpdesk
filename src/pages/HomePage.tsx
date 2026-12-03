import { useLocale } from "@/i18n/LocaleContext";
import { AskAnythingSection } from "@/features/chat/components/AskAnythingSection";
import { ForumPreview } from "@/features/forum/components/ForumPreview";
import { FaqShortcut } from "@/features/chat/components/FaqShortcut";
import { TopHelpers } from "@/features/reputation/components/TopHelpers";
import { hasTourRequest, startTour } from "@/features/onboarding/tour";
import { useEffect } from "react";
import { usePageTitle } from "@/shared/lib/pageTitle";

export function HomePage() {
  const { t } = useLocale();
  usePageTitle(t("home"));

  // First visit after sign-up (or "Replay tour" in Settings): show the guide.
  useEffect(() => {
    if (!hasTourRequest()) return;
    // Let the page and its page transition settle before measuring targets.
    const timer = setTimeout(() => void startTour(t), 500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <AskAnythingSection />
      {/* Phones: quick answers right under the question box, not after the whole forum. */}
      <div className="lg:hidden">
        <FaqShortcut />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_minmax(260px,320px)]">
        <ForumPreview />
        <div className="flex flex-col gap-6">
          <div className="hidden lg:block">
            <FaqShortcut />
          </div>
          <TopHelpers />
        </div>
      </div>
    </div>
  );
}
