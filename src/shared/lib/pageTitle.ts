import { useEffect } from "react";

const SITE = "SDU Helpdesk";

/**
 * The browser tab's title: "Forum · SDU Helpdesk". Each page calls it with its
 * name (a question, course or person once loaded); empty = the site's name.
 * Tabs, history and bookmarks then tell the pages apart.
 */
export function usePageTitle(title?: string | null) {
  useEffect(() => {
    const name = title?.trim().replace(/\s+/g, " ");
    document.title = name ? `${name.length > 60 ? `${name.slice(0, 59)}…` : name} · ${SITE}` : SITE;
  }, [title]);
}
