import { FaqPanel } from "@/features/chat/components/FaqPanel";
import { useLocale } from "@/i18n/LocaleContext";
import { usePageTitle } from "@/shared/lib/pageTitle";

export function FaqPage() {
  const { t } = useLocale();
  usePageTitle(t("faqTitle"));
  return (
    <div className="mx-auto max-w-3xl">
      <FaqPanel />
    </div>
  );
}
