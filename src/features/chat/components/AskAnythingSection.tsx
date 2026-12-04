import { useAuth } from "@/app/AuthContext";
import { useLocale } from "@/i18n/LocaleContext";
import { Card } from "@/shared/ui/Card";
import { Mascot } from "@/shared/ui/Mascot";
import { ArrowUp } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Fragment, useState } from "react";

export function AskAnythingSection() {
  const { t } = useLocale();
  const { user } = useAuth();
  // The whole username ("hello_by_me123" has no first name to pick out); a long
  // one may wrap after "_", "." or "-", never in the middle of a word.
  const [before, after] = t("homeGreeting").split("{name}");
  const name = user?.name
    ? user.name.split(/(?<=[_.-])/).map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {part}
        </Fragment>
      ))
    : null;
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const suggestions = [
    t("suggestionDean"),
    t("suggestionEcts"),
    t("suggestionSyllabus"),
  ] as const;

  function submit(value: string) {
    const q = value.trim();
    if (!q) return;
    navigate("/chat", { viewTransition: true, state: { initialQuery: q } });
  }

  return (
    <Card className="border-none bg-surface shadow-sm" data-tour="ask">
      {/* Barys waves once and greets the student by name. */}
      <div className="mb-4 flex items-center gap-3 sm:gap-4">
        <Mascot mood="hello" once />
        <div className="min-w-0">
          <h2 className="break-words text-lg font-bold text-primary sm:text-xl">
            {name ? (
              <>
                {before}
                {name}
                {after}
              </>
            ) : (
              t("askAnything")
            )}
          </h2>
          <p className="mt-0.5 text-sm text-label">{t("homeGreetingSub")}</p>
        </div>
      </div>
      <div className="relative">
        <textarea
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("askPlaceholder")}
          rows={3}
          className="min-h-[88px] w-full resize-none rounded-2xl border border-border bg-surface px-4 py-3 pr-14 text-sm text-primary placeholder:text-placeholder focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 md:min-h-[72px]"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(query);
            }
          }}
        />
        <button
          type="button"
          onClick={() => submit(query)}
          className="tap absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-brand text-white hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          aria-label={t("send")}
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {suggestions.map((label) => (
          <button
            key={label}
            type="button"
            onClick={() => submit(label)}
            className="tap relative rounded-full border border-border bg-background-2 px-3 py-1.5 text-xs font-medium text-primary hover:bg-background-2-hover"
          >
            {label}
          </button>
        ))}
      </div>
    </Card>
  );
}
