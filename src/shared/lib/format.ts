export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return (parts[0]!.charAt(0) + parts[parts.length - 1]!.charAt(0)).toUpperCase();
}

/**
 * Looks like an email address. Which domains may register (students:
 * @sdu.edu.kz; staff listed in MODERATOR_EMAILS/ADMIN_EMAILS: any) is decided
 * by the backend, so the website doesn't hard-code it.
 */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

const SDU_DOMAIN = "sdu.edu.kz";
/** Near-misses too far apart for the letter count below. */
const SDU_DOMAIN_SLIPS = new Set(["sdu.kz", "sdu.edu", "edu.sdu.kz", "sdu.edu.com", "sdu.edu.kz.kz"]);

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * "240103115@sdu.edu.k" → "240103115@sdu.edu.kz": the address with the SDU
 * domain when the typed one is a slip of it (1–2 letters off), else null.
 * Only a suggestion for the sign-up form; it never decides who may register.
 */
export function suggestSduEmail(email: string): string | null {
  const value = email.trim();
  const at = value.lastIndexOf("@");
  if (at < 1) return null;
  const domain = value.slice(at + 1).toLowerCase();
  if (!domain || domain === SDU_DOMAIN) return null;
  if (SDU_DOMAIN_SLIPS.has(domain) || editDistance(domain, SDU_DOMAIN) <= 2) {
    return `${value.slice(0, at)}@${SDU_DOMAIN}`;
  }
  return null;
}

/** 3–20 letters (any alphabet), digits, "_", "." or "-"; no spaces. */
export function isValidUsername(username: string): boolean {
  return /^[\p{L}\p{N}_.-]{3,20}$/u.test(username);
}

export function formatRelativeTime(iso: string, locale: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return locale.startsWith("ru") ? "только что" : locale === "kz" ? "жаңа ғана" : "just now";
  if (diffMin < 60) {
    return locale.startsWith("ru")
      ? `${diffMin} мин. назад`
      : locale === "kz"
        ? `${diffMin} мин бұрын`
        : `${diffMin}m ago`;
  }
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) {
    return locale.startsWith("ru")
      ? `${diffH} ч. назад`
      : locale === "kz"
        ? `${diffH} сағ бұрын`
        : `${diffH}h ago`;
  }
  const diffD = Math.floor(diffH / 24);
  return locale.startsWith("ru")
    ? `${diffD} дн. назад`
    : locale === "kz"
      ? `${diffD} күн бұрын`
      : `${diffD}d ago`;
}
