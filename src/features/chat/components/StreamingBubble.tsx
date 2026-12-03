import { memo, useEffect, useRef, useState, type MutableRefObject } from "react";

// The model sends text in uneven bursts (2 letters, then 20 at once, then a
// pause). Shown as it arrives, that jerks. This bubble types it out instead:
// every screen frame it reveals a share of what is still hidden, so the text
// runs at the model's own pace, slightly behind it, without jumps and
// without stopping between bursts.
const LAG_MS = 350; // how far, roughly, the typing trails the model
// A fast model (Gemini) sends the whole answer within half a second: without a
// top speed it would flash in. About 60 words a second still reads as typing.
const MAX_CHARS_PER_MS = 0.35;
// Once the whole answer is in, the rest is typed at least this fast (the
// share-of-the-gap pace would crawl through the last words).
const FINISH_CHARS_PER_MS = 0.12;

/** Shared with the page: letters on screen, and whether the answer is complete. */
export interface TypingProgress {
  shown: number;
  finishing: boolean;
}

export const newTypingProgress = (): TypingProgress => ({ shown: 0, finishing: false });

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The answer being written. text is everything received so far; onGrow runs
 * after each frame that added letters (to keep the chat scrolled down).
 */
export const StreamingBubble = memo(function StreamingBubble({
  text,
  onGrow,
  progress,
}: {
  text: string;
  onGrow: () => void;
  /** How many letters are on screen now (see waitForTyping). */
  progress?: MutableRefObject<TypingProgress>;
}) {
  const [shown, setShown] = useState(0);
  const textRef = useRef(text);
  textRef.current = text;
  const onGrowRef = useRef(onGrow);
  onGrowRef.current = onGrow;
  const progressRef = useRef(progress);
  progressRef.current = progress;

  // A reset (the model starts again) makes the text shorter: start over.
  if (shown > text.length) setShown(text.length);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let frame = 0;
    let last = performance.now();
    let position = 0; // fractional, so slow typing still moves every few frames
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const target = textRef.current.length;
      if (position > target) position = target;
      if (position < target) {
        // Close a share of the gap each frame: big bursts speed it up, and the
        // tail keeps it moving while the next piece is on its way.
        const floor = progressRef.current?.current.finishing ? dt * FINISH_CHARS_PER_MS : dt / 150;
        const step = Math.max((target - position) * (1 - Math.exp(-dt / LAG_MS)), floor);
        position += Math.min(step, dt * MAX_CHARS_PER_MS);
        position = Math.min(position, target);
        const next = Math.floor(position);
        setShown((current) => (current === next ? current : next));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const visible = prefersReducedMotion() ? text : text.slice(0, shown);
  if (progress) progress.current.shown = visible.length;
  useEffect(() => {
    onGrowRef.current();
  }, [visible.length]);
  // Gone from the screen (another chat opened): nobody needs to wait for it.
  useEffect(() => {
    if (!progress) return;
    return () => {
      progress.current.shown = Number.POSITIVE_INFINITY;
    };
  }, [progress]);

  return (
    <div className="mr-auto max-w-[90%] rounded-2xl rounded-bl-md bg-background-2 px-4 py-2.5 text-sm text-primary">
      <p className="whitespace-pre-wrap">
        {visible}
        <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 rounded-sm bg-brand/60 motion-safe:animate-pulse" aria-hidden />
      </p>
    </div>
  );
});

/**
 * Resolves once the bubble has typed out `length` letters (or after maxMs, or
 * when Stop is pressed: the answer is complete by then, so it shows whole), so
 * the finished answer replaces the bubble only when the typing is done.
 */
export function waitForTyping(
  progress: MutableRefObject<TypingProgress>,
  length: number,
  signal?: AbortSignal,
  maxMs = 5000,
): Promise<void> {
  if (prefersReducedMotion()) return Promise.resolve();
  progress.current.finishing = true;
  const until = performance.now() + maxMs;
  return new Promise((resolve) => {
    const check = () => {
      if (progress.current.shown >= length || signal?.aborted || performance.now() > until) resolve();
      // A timer, not a frame: a background tab gets no frames, and the cap must still end the wait.
      else window.setTimeout(check, 50);
    };
    check();
  });
}
