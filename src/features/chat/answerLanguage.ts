// The bot's knowledge base has many entries in one language only (e.g. a
// Russian answer about the copy centre). The search finds them from a question
// in any language and the AI explains them in the student's language, but
// the stored answer is quoted word for word. When the two are in different
// languages, the chat shows the explanation as the answer and folds the
// original away (AssistantContent), so an English question never gets a
// Russian reply on top.
import type { UiChatMessage } from "./api";

export type TextLang = "kz" | "ru" | "en";

/** The names of the languages as their speakers write them. */
export const LANG_NAME: Record<TextLang, string> = { kz: "Қазақша", ru: "Русский", en: "English" };

const KAZAKH = /[әғқңөұүһіӘҒҚҢӨҰҮҺІ]/;

/** The language a text is written in, by its letters (undefined: too few letters to tell). */
export function textLang(text: string): TextLang | undefined {
  const cyrillic = (text.match(/[Ѐ-ӿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (cyrillic + latin < 8) return undefined;
  if (cyrillic > latin) return KAZAKH.test(text) ? "kz" : "ru";
  return "en";
}

/**
 * The stored source answer's language when it differs from the AI's
 * explanation (the reply language), else undefined. Kazakh and Russian
 * answers often mix both, so only clear differences count.
 */
export function sourceInOtherLanguage(msg: Pick<UiChatMessage, "forumAnswer" | "aiExplanation">): TextLang | undefined {
  if (!msg.forumAnswer || !msg.aiExplanation) return undefined;
  const source = textLang(msg.forumAnswer);
  const reply = textLang(msg.aiExplanation);
  return source && reply && source !== reply ? source : undefined;
}

/**
 * The words of a text that carry meaning (3+ letters or any digits), lower
 * case, cut to 5 letters: Kazakh and Russian change word endings when the AI
 * rephrases ("коридор" / "коридоре", "ғимарат" / "ғимаратта").
 */
function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => w.length >= 3 || /\d/.test(w))
    .map((w) => (/\d/.test(w) ? w : w.slice(0, 5)));
}

/** Share of the source's words that the explanation also uses, and how much longer it is. */
function overlap(msg: Pick<UiChatMessage, "forumAnswer" | "aiExplanation">) {
  const source = contentWords(msg.forumAnswer ?? "");
  const explanation = contentWords(msg.aiExplanation ?? "");
  if (source.length < 4) return undefined;
  const said = new Set(explanation);
  return { covered: source.filter((w) => said.has(w)).length / source.length, longer: explanation.length / source.length };
}

/**
 * Does the AI explanation only restate the stored answer (same language, at
 * least 70% of the answer's words in it, and not much longer)? Then the chat
 * shows the answer once instead of the same thing twice.
 */
export function explanationRestatesSource(msg: Pick<UiChatMessage, "forumAnswer" | "aiExplanation">): boolean {
  if (!msg.forumAnswer || !msg.aiExplanation || sourceInOtherLanguage(msg)) return false;
  const o = overlap(msg);
  return !!o && o.covered >= 0.7 && o.longer <= 1.6;
}

/**
 * Is the source folded under the explanation? Yes when it is in another
 * language ({lang} names it), or when the explanation retells it in other
 * words and adds a little (40%+ of its words, measured on 238 stored answers:
 * those are paraphrases, often with an extra detail worth keeping). Then the
 * explanation is the answer and the source is one tap away, never twice.
 */
export function foldedSource(msg: Pick<UiChatMessage, "forumAnswer" | "aiExplanation">): { lang?: TextLang } | undefined {
  if (!msg.forumAnswer || !msg.aiExplanation) return undefined;
  const lang = sourceInOtherLanguage(msg);
  if (lang) return { lang };
  if (explanationRestatesSource(msg)) return undefined;
  const o = overlap(msg);
  return o && o.covered >= 0.4 ? {} : undefined;
}
