import { dailyResetTime, useDailyResetRefresh } from "@/features/chat/dailyReset";
import { Mascot } from "@/shared/ui/Mascot";
import { useAuth } from "@/app/AuthContext";
import { faqText, type FaqEntry } from "@/entities/faq";
import {
  askChatStream,
  askFaq,
  askResponseToUiMessage,
  chatErrorMessage,
  chatKeys,
  fetchChatStatus,
  isDailyLimit,
  toConversation,
  upsertConversation,
  useChatMessages,
  type ConversationList as ConversationListData,
  type ChatConversation,
  type ConversationMessages,
  type UiChatMessage,
} from "@/features/chat/api";
import { AnswerActions } from "@/features/chat/components/AnswerActions";
import { AssistantContent } from "@/features/chat/components/AssistantContent";
import { StreamingBubble, newTypingProgress, waitForTyping } from "@/features/chat/components/StreamingBubble";
import { ConversationList } from "@/features/chat/components/ConversationList";
import { CreateThreadDialog } from "@/features/forum/components/CreateThreadDialog";
import { FaqQuickReplies } from "@/features/chat/components/FaqQuickReplies";
import { useFaqs } from "@/features/faq/api";
import { UserAvatar } from "@/features/profile/components/UserAvatar";
import { useLocale } from "@/i18n/LocaleContext";
import { cn } from "@/shared/lib/cn";
import { getErrorData, getErrorStatus } from "@/shared/api/client";
import { Button } from "@/shared/ui/Button";
import { Card } from "@/shared/ui/Card";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUp, ChevronDown, CornerDownRight, History, Hourglass, Loader2, MessageSquarePlus, Plus, Square, X, Zap } from "lucide-react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePageTitle } from "@/shared/lib/pageTitle";

type UiChatMessageWithRetry = UiChatMessage & { onRetry?: () => void };

/** Questions the student may ask next: one tap asks them. */
function FollowupQuestions({
  questions,
  disabled,
  onAsk,
}: {
  questions: string[];
  disabled: boolean;
  onAsk: (question: string) => void;
}) {
  const { t } = useLocale();
  return (
    <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={t("chatFollowupsLabel")}>
      {questions.map((q) => (
        <button
          key={q}
          type="button"
          disabled={disabled}
          onClick={() => onAsk(q)}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-left text-xs font-medium text-primary transition-colors hover:border-primary/40 hover:bg-background-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CornerDownRight className="h-3 w-3 shrink-0 text-label" aria-hidden />
          <span className="min-w-0">{q}</span>
        </button>
      ))}
    </div>
  );
}

/** Where a question goes: a saved chat, or "new" (the server creates the chat). */
interface Target {
  key: string;
  conversationId?: string;
}

const NEW_CHAT = "new";

/** The phone version of the chat list: a panel sliding over the page. */
function ChatListSheet({ activeId, onClose }: { activeId?: string; onClose: () => void }) {
  const { t } = useLocale();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // On <body>: the page area is its own layer (page transitions) and would trap it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex bg-brand/30 dark:bg-black/60 lg:hidden">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-list-title"
        className="flex w-[85%] max-w-xs flex-col bg-surface p-4 shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="chat-list-title" className="text-lg font-bold text-primary">
            {t("chats")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-label hover:bg-background-2"
            aria-label={t("close")}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <Button asChild variant="secondary" size="sm" className="mb-3 justify-start">
          <Link to="/chat" onClick={onClose}>
            <Plus className="h-4 w-4" />
            {t("newChat")}
          </Link>
        </Button>
        <ConversationList activeId={activeId} onNavigate={onClose} />
      </div>
      <div className="flex-1" aria-hidden onClick={onClose} />
    </div>,
    document.body,
  );
}

/**
 * In place of a question box when today's AI questions are used up: when they
 * come back, and that the FAQ buttons and the forum still work.
 */
function DailyLimitNotice({ limit, onForum }: { limit: number; onForum: () => void }) {
  const { t, locale } = useLocale();
  return (
    <div className="mb-2 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm dark:border-amber-900/60 dark:bg-amber-950/30" role="status">
      <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-primary">{t("chatDailyLimitTitle").replace("{n}", String(limit))}</p>
          <p className="text-label">{t("chatDailyLimitBody").replace("{time}", dailyResetTime(locale))}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={onForum} className="mt-2 shrink-0 sm:mt-0">
          <MessageSquarePlus className="h-4 w-4" />
          {t("searchAskForum")}
        </Button>
      </div>
    </div>
  );
}

export function ChatPage() {
  const { t, locale, plural } = useLocale();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { conversationId } = useParams();
  const key = conversationId ?? NEW_CHAT;
  const keyRef = useRef(key);
  keyRef.current = key;

  const saved = useChatMessages(conversationId);
  const [input, setInput] = useState("");
  // Messages not saved on the server yet (the question being answered, errors), per chat.
  const [drafts, setDrafts] = useState<Record<string, UiChatMessageWithRetry[]>>({});
  // The chat whose question is being answered: one at a time (the server allows one).
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  const [slow, setSlow] = useState(false);
  // Instant answers (FAQ) that just arrived: they fade in once.
  const [freshIds, setFreshIds] = useState<ReadonlySet<string>>(() => new Set());
  // The answer the model is writing right now (shown as it arrives).
  const [streaming, setStreaming] = useState<{ key: string; text: string } | null>(null);
  // Letters the streaming bubble has typed out so far (it trails the model).
  const typedRef = useRef(newTypingProgress());
  const [listOpen, setListOpen] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);
  const hasFaqButtons = (useFaqs().data ?? []).some((f) => f.pinned);
  const closeList = useCallback(() => setListOpen(false), []);
  // "Ask on the forum" under an answer: the new-question dialog with that question.
  const [forumDraft, setForumDraft] = useState<string | null>(null);
  const closeForumDraft = useCallback(() => setForumDraft(null), []);
  const [assistantStatus, setAssistantStatus] = useState<"ok" | "degraded" | "unknown">("unknown");
  // AI questions left today (null = no daily limit for this account).
  const [daily, setDaily] = useState<{ limit: number; left: number } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const initialHandled = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const translate = useCallback(
    (key: string) => t(key as Parameters<typeof t>[0]),
    [t],
  );

  // The assistant's state and today's questions; asked again after midnight
  // while they're used up (useDailyResetRefresh).
  const statusMounted = useRef(true);
  const loadStatus = useCallback(() => {
    fetchChatStatus().then(
      (s) => {
        if (!statusMounted.current) return;
        setAssistantStatus(s.status);
        setDaily(s.dailyLimit !== undefined && s.dailyLeft !== undefined ? { limit: s.dailyLimit, left: s.dailyLeft } : null);
      },
      () => statusMounted.current && setAssistantStatus("degraded"),
    );
  }, []);
  useEffect(() => {
    statusMounted.current = true;
    loadStatus();
    return () => {
      statusMounted.current = false;
      abortRef.current?.abort();
    };
  }, [loadStatus]);
  useDailyResetRefresh(daily?.left === 0, loadStatus);

  // The first answer after a pause can take up to a minute on a local model: tell the student we are still working.
  useEffect(() => {
    if (!pendingKey) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 15_000);
    return () => window.clearTimeout(timer);
  }, [pendingKey]);

  const setDraft = useCallback((k: string, update: (list: UiChatMessageWithRetry[]) => UiChatMessageWithRetry[]) => {
    setDrafts((d) => ({ ...d, [k]: update(d[k] ?? []) }));
  }, []);

  // retryBubbleId: re-sending a question whose bubble is already on screen.
  // faqId: an FAQ button, answered from the FAQ at once instead of by the model.
  const sendUserMessage = useCallback(
    async (text: string, initialTarget: Target, retryBubbleId?: string, faqId?: string) => {
      const trimmed = text.trim();
      if (!trimmed || pendingRef.current) return;

      // The target can change while answering: a new chat gets its id with the first text.
      const target = { ...initialTarget };
      // True once the server saved the question (it sends the conversation with the first text).
      let started = false;
      let partial = "";
      typedRef.current = newTypingProgress();
      const ac = new AbortController();
      abortRef.current = ac;
      const bubbleId = retryBubbleId ?? crypto.randomUUID();
      if (!retryBubbleId) setDraft(target.key, (list) => [...list, { id: bubbleId, role: "user", text: trimmed }]);
      if (target.key === keyRef.current) setInput("");
      pendingRef.current = target.key;
      setPendingKey(target.key);

      // A new chat now exists on the server: continue under its id (drafts, cache,
      // address), so stopping or reloading keeps it.
      const adoptConversation = (conv: ChatConversation) => {
        queryClient.setQueryData<ConversationListData>(chatKeys.conversations, (old) => upsertConversation(old, conv));
        if (target.key !== NEW_CHAT) return;
        const from = target.key;
        target.key = conv.id;
        target.conversationId = conv.id;
        setDrafts((d) => ({ ...d, [conv.id]: d[from] ?? [], [from]: [] }));
        setStreaming((st) => (st && st.key === from ? { ...st, key: conv.id } : st));
        queryClient.setQueryData<ConversationMessages>(chatKeys.messages(conv.id), (old) => old ?? { conversation: conv, messages: [] });
        pendingRef.current = conv.id;
        setPendingKey(conv.id);
        if (keyRef.current === from) navigate(`/chat/${conv.id}`, { replace: true });
      };

      try {
        const res = faqId
          ? await askFaq(faqId, locale, target.conversationId, ac.signal)
          : await askChatStream(
              trimmed,
              target.conversationId,
              {
                onConversation: (conv) => {
                  started = true;
                  adoptConversation(conv);
                },
                onDelta: (piece) => {
                  partial += piece;
                  setStreaming({ key: target.key, text: partial });
                },
                onReset: () => {
                  partial = "";
                  setStreaming({ key: target.key, text: "" });
                },
              },
              ac.signal,
            );
        // Let the bubble finish typing before the finished answer replaces it.
        if (partial) await waitForTyping(typedRef, partial.length, ac.signal);
        setAssistantStatus("ok");
        if (res.daily_left !== undefined) {
          const left = res.daily_left;
          setDaily((d) => (d ? { ...d, left } : d));
        }
        const conv = toConversation(res.conversation);
        adoptConversation(conv);
        const answer = askResponseToUiMessage(res);
        if (faqId) setFreshIds((ids) => new Set(ids).add(answer.id));
        const answered: UiChatMessage[] = [{ id: bubbleId, role: "user", text: trimmed }, answer];
        const messagesKey = chatKeys.messages(conv.id);
        if (queryClient.getQueryData(messagesKey)) {
          queryClient.setQueryData<ConversationMessages>(messagesKey, (old) => ({
            conversation: conv,
            messages: [...(old?.messages ?? []), ...answered],
          }));
        } else {
          void queryClient.invalidateQueries({ queryKey: messagesKey });
        }
        if (!queryClient.getQueryData(chatKeys.conversations)) {
          void queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
        }
        setDraft(target.key, (list) => list.filter((m) => m.id !== bubbleId));
      } catch (err) {
        // Once started, the server keeps the question (and the text so far, as a
        // stopped answer): show its copy instead of the local bubble.
        const showSaved = async () => {
          await queryClient.invalidateQueries({ queryKey: chatKeys.messages(target.conversationId!) });
          setDraft(target.key, (list) => list.filter((m) => m.id !== bubbleId));
        };
        if (ac.signal.aborted) {
          if (started && target.conversationId) {
            // Show the question and the text so far at once (the server saves the
            // same a moment later), then load the saved copy (it can be rated).
            const stoppedText = partial.trim();
            queryClient.setQueryData<ConversationMessages>(chatKeys.messages(target.conversationId), (old) =>
              old
                ? {
                    ...old,
                    messages: [
                      ...old.messages,
                      { id: bubbleId, role: "user", text: trimmed },
                      ...(stoppedText
                        ? [{ id: `${bubbleId}-stopped`, role: "assistant" as const, text: stoppedText, basis: "stopped" }]
                        : []),
                    ],
                  }
                : old,
            );
            setDraft(target.key, (list) => list.filter((m) => m.id !== bubbleId));
            const convId = target.conversationId;
            window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: chatKeys.messages(convId) }), 1500);
          } else {
            // Stopped before anything was saved: give the question back to edit.
            setDraft(target.key, (list) => list.filter((m) => m.id !== bubbleId));
            if (target.key === keyRef.current) setInput(trimmed);
          }
          return;
        }
        if (started) await showSaved();
        const errMsg = getErrorStatus(err) === 404 ? t("chatNotFound") : chatErrorMessage(err, translate);
        const errId = crypto.randomUUID();
        setDraft(target.key, (list) => [
          ...list,
          {
            id: errId,
            role: "assistant",
            text: errMsg,
            error: true,
            retryQuestion: trimmed,
            onRetry: () => {
              setDraft(target.key, (l) => l.filter((x) => x.id !== errId));
              // The saved question is already on screen; otherwise re-use the local bubble.
              void sendUserMessage(trimmed, target, started ? undefined : bubbleId, faqId);
            },
          },
        ]);
        if (getErrorStatus(err) === 503) setAssistantStatus("degraded");
        if (isDailyLimit(err)) {
          const limit = Number(getErrorData(err)?.limit) || 0;
          setDaily((d) => ({ limit: d?.limit ?? limit, left: 0 }));
        }
      } finally {
        setStreaming(null);
        if (abortRef.current === ac) abortRef.current = null;
        pendingRef.current = null;
        setPendingKey(null);
      }
    },
    [locale, navigate, queryClient, setDraft, t, translate],
  );

  const stopAnswer = () => abortRef.current?.abort();

  // A question asked on the home page arrives here and starts a new chat.
  useEffect(() => {
    if (initialHandled.current) return;
    const initial = (location.state as { initialQuery?: string } | null)?.initialQuery;
    if (initial && !conversationId) {
      initialHandled.current = true;
      void sendUserMessage(initial, { key: NEW_CHAT });
      // Clear the question so a reload or "back" doesn't send it again. Through
      // the router: window.history.replaceState({}) would also wipe the
      // router's own entry data and confuse back/forward navigation.
      navigate(".", { replace: true, state: null });
    }
  }, [location.state, sendUserMessage, conversationId, navigate]);

  // Text handed over without sending (e.g. a forum search that found
  // nothing): put it in the input so the student can add to it, then send.
  useEffect(() => {
    const draft = (location.state as { draftQuery?: string } | null)?.draftQuery;
    if (!draft) return;
    setInput(draft);
    navigate(".", { replace: true, state: null });
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [location.state, navigate]);

  const notFound = Boolean(conversationId) && saved.isError && getErrorStatus(saved.error) === 404;
  const historyLoading = Boolean(conversationId) && saved.isPending;
  const messages: UiChatMessageWithRetry[] = [
    ...(conversationId ? (saved.data?.messages ?? []) : []),
    ...(drafts[key] ?? []),
  ];
  const loading = pendingKey === key;
  const busyElsewhere = pendingKey !== null && !loading;
  const title = conversationId ? saved.data?.conversation.title || (saved.data ? t("chatUntitled") : "") : t("newChat");
  usePageTitle(title || t("newChat"));

  // While an answer is being typed out, stay at the bottom without animation
  // (a new smooth scroll for every letter would shake), and only if the
  // student hasn't scrolled up to read something.
  const scrollRef = useRef<HTMLDivElement>(null);

  // Jump to the end when a chat opens; scroll smoothly as new messages arrive.
  // Only the message list scrolls: scrollIntoView also scrolled the page, which
  // on phones pushed the chat's title row under the site header.
  const lastKey = useRef(key);
  useEffect(() => {
    const switched = lastKey.current !== key;
    lastKey.current = key;
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: switched ? "auto" : "smooth" });
  }, [key, messages.length, loading]);
  const followAnswer = useCallback(() => {
    const el = scrollRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, []);

  const send = () => void sendUserMessage(input, { key, conversationId });
  const sendFaq = (entry: FaqEntry) => {
    setFaqOpen(false);
    void sendUserMessage(faqText(entry, locale).question, { key, conversationId }, undefined, entry.id);
  };
  const inputDisabled = pendingKey !== null || notFound || historyLoading;

  // Phones: the screen minus the header (61px), the page's top padding and
  // the bottom bar (78px + the home-bar area), so the question box and the
  // "N AI questions left" line stay above the bar and the page never scrolls.
  return (
    <div className="mx-auto flex h-[calc(100dvh-10.5rem-env(safe-area-inset-bottom))] max-w-5xl gap-4 md:h-[calc(100dvh-6rem)]">
      <Card className="hidden w-60 shrink-0 flex-col p-3 md:p-3 lg:flex xl:w-72">
        <h2 className="mb-2 px-2 text-sm font-bold text-primary">{t("chats")}</h2>
        <ConversationList activeId={conversationId} />
      </Card>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setListOpen(true)}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-border/60 bg-surface px-2.5 text-sm font-semibold text-primary hover:bg-background-2 lg:hidden"
          >
            {/* Named: a bare clock icon wasn't read as "my chats". */}
            <History className="h-4 w-4" aria-hidden />
            {t("chats")}
          </button>
          <h1 className="min-w-0 truncate text-xl font-bold text-primary" title={title}>
            {title || " "}
          </h1>
        </div>
        {assistantStatus === "degraded" ? (
          <p className="rounded-xl border border-border bg-background-2 px-3 py-2 text-sm text-label" role="status">
            {t("chatDegradedBanner")}
          </p>
        ) : null}
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-1">
            {notFound ? (
              <div className="space-y-3">
                <p className="text-sm text-label">{t("chatNotFound")}</p>
                <Button asChild size="sm">
                  <Link to="/chat" replace>
                    <Plus className="h-4 w-4" />
                    {t("newChat")}
                  </Link>
                </Button>
              </div>
            ) : historyLoading ? (
              <p className="text-sm text-label">{t("loading")}</p>
            ) : conversationId && saved.isError ? (
              <p className="text-sm text-error">{t("serverUnavailable")}</p>
            ) : messages.length === 0 ? (
              <div>
                <div className="flex items-center gap-3">
                  <Mascot mood="hello" size="sm" />
                  <p className="text-sm text-label">{t("chatGreeting")}</p>
                </div>
                <FaqQuickReplies onSelect={sendFaq} disabled={pendingKey !== null} />
              </div>
            ) : (
              messages.map((msg, index) =>
                msg.role === "user" ? (
                  <div key={msg.id} className="flex items-end justify-end gap-2">
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-sm text-white">
                      {msg.text}
                    </div>
                    <UserAvatar name={user?.name ?? ""} className="h-7 w-7 text-[10px]" />
                  </div>
                ) : (
                  <div
                    key={msg.id}
                    className={cn("mr-auto max-w-[90%]", freshIds.has(msg.id) && "motion-safe:animate-answer-in")}
                    onAnimationEnd={(e) => {
                      if (e.target !== e.currentTarget || !freshIds.has(msg.id)) return;
                      setFreshIds((ids) => {
                        const next = new Set(ids);
                        next.delete(msg.id);
                        return next;
                      });
                    }}
                  >
                    <div
                      className={cn(
                        "rounded-2xl rounded-bl-md px-4 py-2.5 text-sm text-primary",
                        msg.error ? "border border-error/30 bg-surface" : "bg-background-2",
                      )}
                    >
                      <AssistantContent msg={msg} question={messages[index - 1]?.role === "user" ? messages[index - 1]!.text : undefined} />
                    </div>
                    {msg.error ? null : (
                      <AnswerActions
                        msg={msg}
                        conversationId={conversationId}
                        onAskForum={() => {
                          const question = messages[index - 1]?.role === "user" ? messages[index - 1]!.text : "";
                          setForumDraft(question.slice(0, 120));
                        }}
                        onAskAgain={
                          // The AI was down: the latest such answer offers to ask the same question again.
                          index === messages.length - 1 && msg.basis === "unavailable" && messages[index - 1]?.role === "user"
                            ? () => void sendUserMessage(messages[index - 1]!.text, { key, conversationId })
                            : undefined
                        }
                      />
                    )}
                    {/* Only under the latest answer: older suggestions are out of date. */}
                    {index === messages.length - 1 && !loading && msg.followups?.length ? (
                      <FollowupQuestions
                        questions={msg.followups}
                        disabled={pendingKey !== null}
                        onAsk={(q) => void sendUserMessage(q, { key, conversationId })}
                      />
                    ) : null}
                  </div>
                ),
              )
            )}
            {loading && streaming?.key === key && streaming.text ? (
              <StreamingBubble text={streaming.text} onGrow={followAnswer} progress={typedRef} />
            ) : loading ? (
              <p className="flex items-center gap-3 text-sm text-label" aria-live="polite">
                <Mascot mood="think" size="sm" />
                {slow ? t("chatSlowHint") : t("chatTyping")}
              </p>
            ) : null}
          </div>
          <div className="relative mt-3 border-t border-border/50 pt-3">
            {/* In a chat that already has messages, the FAQ buttons fold out above the input. */}
            {hasFaqButtons && messages.length > 0 && !notFound ? (
              <div className="mb-2">
                <button
                  type="button"
                  aria-expanded={faqOpen}
                  onClick={() => setFaqOpen((o) => !o)}
                  className="tap relative inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-label hover:bg-background-2 hover:text-primary"
                >
                  <Zap className="h-3.5 w-3.5 text-accent" aria-hidden />
                  {t("chatQuickQuestions")}
                  <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", faqOpen && "rotate-180")} aria-hidden />
                </button>
                {faqOpen ? (
                  <div className="max-h-48 overflow-y-auto">
                    <FaqQuickReplies hideTitle onSelect={sendFaq} disabled={pendingKey !== null} />
                  </div>
                ) : null}
              </div>
            ) : null}
            {daily && daily.left === 0 ? <DailyLimitNotice limit={daily.limit} onForum={() => setForumDraft(input.trim())} /> : null}
            {busyElsewhere ? (
              <p className="mb-2 flex items-center gap-2 text-xs text-label" aria-live="polite">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                {t("chatWaitingOther")}
              </p>
            ) : null}
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t("askPlaceholder")}
              rows={2}
              disabled={inputDisabled || daily?.left === 0}
              className="w-full resize-none rounded-xl border border-border px-3 py-2 pr-12 text-sm focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            {daily && daily.left > 0 && daily.left <= 5 ? (
              <p className="mt-1 flex items-center gap-1 text-xs text-label" aria-live="polite">
                <Hourglass className="h-3 w-3" aria-hidden />
                {plural(daily.left, "chatDailyLeft")}
              </p>
            ) : null}
            {loading ? (
              <button
                type="button"
                onClick={stopAnswer}
                className="tap absolute bottom-5 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-brand text-white hover:bg-brand-hover"
                aria-label={t("chatStop")}
                title={t("chatStop")}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={inputDisabled || !input.trim() || daily?.left === 0}
                onClick={send}
                className="tap absolute bottom-5 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-brand text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                aria-label={t("send")}
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </Card>
      </div>

      {listOpen ? <ChatListSheet activeId={conversationId} onClose={closeList} /> : null}
      <CreateThreadDialog open={forumDraft !== null} onClose={closeForumDraft} initialTitle={forumDraft ?? ""} />
    </div>
  );
}
