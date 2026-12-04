import type { Locale } from "@/i18n/translations";

// Dates in the site's language. Chrome and Android ship no Kazakh month or
// weekday names ("kk" gives "2026 M12" and "M12 3, Thu"), so Kazakh dates are
// built from the names below; English and Russian use the browser's Intl.

const KZ_MONTHS = ["қаңтар", "ақпан", "наурыз", "сәуір", "мамыр", "маусым", "шілде", "тамыз", "қыркүйек", "қазан", "қараша", "желтоқсан"];
const KZ_MONTHS_SHORT = ["қаң.", "ақп.", "нау.", "сәу.", "мам.", "мау.", "шіл.", "там.", "қыр.", "қаз.", "қар.", "жел."];
/** Sunday first, like Date.getDay(). */
const KZ_WEEKDAYS = ["жс", "дс", "сс", "ср", "бс", "жм", "сб"];

export type DateStyle =
  /** 3 December */
  | "day"
  /** Thu, 3 December */
  | "dayWeekday"
  /** 3 Dec */
  | "dayShort"
  /** December 2026 */
  | "monthYear"
  /** 3 December, 14:05 */
  | "dayTime"
  /** 3 December 2026, 14:05 */
  | "dateTime";

const INTL_OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  day: { day: "numeric", month: "long" },
  dayWeekday: { weekday: "short", day: "numeric", month: "long" },
  dayShort: { day: "numeric", month: "short" },
  monthYear: { month: "long", year: "numeric" },
  dayTime: { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  dateTime: { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
};

const pad = (n: number) => String(n).padStart(2, "0");

export function formatDate(value: Date | string, locale: Locale, style: DateStyle): string {
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  if (locale !== "kz") return d.toLocaleString(locale, INTL_OPTIONS[style]);

  const day = `${d.getDate()} ${KZ_MONTHS[d.getMonth()]}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  switch (style) {
    case "day":
      return day;
    case "dayWeekday":
      return `${KZ_WEEKDAYS[d.getDay()]}, ${day}`;
    case "dayShort":
      return `${d.getDate()} ${KZ_MONTHS_SHORT[d.getMonth()]}`;
    case "monthYear":
      return `${d.getFullYear()} ж. ${KZ_MONTHS[d.getMonth()]}`;
    case "dayTime":
      return `${day}, ${time}`;
    case "dateTime":
      return `${d.getFullYear()} ж. ${day}, ${time}`;
  }
}
