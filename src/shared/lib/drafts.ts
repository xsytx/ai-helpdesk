// Unsent forum drafts kept for this tab (sessionStorage). Keys carry the
// account's id, so another student logging in here never sees them; logging
// out removes them all.
const PREFIX = "ai_helpdesk_draft_";

export const answerDraftKey = (userId: string, threadId: string) => `${PREFIX}answer_${userId}_${threadId}`;
export const questionDraftKey = (userId: string) => `${PREFIX}question_${userId}`;

export function clearDrafts() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    keys.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Storage blocked: nothing was saved either.
  }
}
