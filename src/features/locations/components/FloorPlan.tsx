// One floor plan with its points: zoom (buttons, pinch and double-tap on
// touch screens, a trackpad pinch, and the wheel where asked), drag to pan,
// click a point or an empty spot, and, in the admin editor,
// drag a point (or a new, unsaved one) to move it. Everything is drawn in the
// plan image's own pixels (viewBox); clicks are converted with the SVG's
// screen matrix, so a point's position never depends on the screen (see
// sdu-map-export/README.md).
import { useTheme } from "@/shared/lib/theme";
import { useLocale } from "@/i18n/LocaleContext";
import { cn } from "@/shared/lib/cn";
import { Mascot } from "@/shared/ui/Mascot";
import { Maximize2, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { COLOR } from "../campusShapes";
import type { SchemeBlock } from "../places";
import { FLOORS, PLAN_BLOCKS, TYPE_META, pointLabel, type MapFloor, type MapPoint } from "../mapPoints";

interface View { x: number; y: number; w: number }

const DRAFT = "__draft";
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface FloorPlanProps {
  floor: MapFloor;
  /** All points (the plan shows its floor's). */
  points: MapPoint[];
  /** Points to show big, labelled and pulsing (the place you look for). */
  highlight?: string[];
  /** Helper points to show labelled next to it (the nearest toilet or stairs). */
  secondary?: string[];
  /** Fade every point that isn't highlighted, secondary or selected (a category is marked). */
  dimOthers?: boolean;
  /** The point being edited (a ring; it can be dragged when onPointMove is given). */
  selectedId?: string;
  /** Points with open "Report a mistake" reports: a red mark and the count. */
  reported?: Record<string, number>;
  /** A block letter to highlight when the room itself is not on the plan yet. */
  block?: string;
  /** Where to look (w = how wide an area); changing `key` moves the view there. */
  focus?: { x: number; y: number; key: string; w?: number } | null;
  onPointClick?: (p: MapPoint) => void;
  /** A click on the plan itself (not a point), in plan pixels. */
  onPlanClick?: (x: number, y: number) => void;
  /** The plan is waiting for a spot to be picked: a crosshair cursor. */
  picking?: boolean;
  /**
   * Touch screens, the plan inside a page: one finger scrolls the page (taps
   * still pick), two fingers move and zoom the plan, and a one-finger drag
   * shows "use two fingers". Off (full screen, the editor): one finger moves it.
   */
  cooperative?: boolean;
  /** Dropping a dragged point (only the selected one can be dragged). */
  onPointMove?: (p: MapPoint, x: number, y: number) => void;
  /** A new, unsaved point: shown and draggable (onDraftMove). */
  draft?: { x: number; y: number } | null;
  onDraftMove?: (x: number, y: number) => void;
  /** A suggested spot (a student's "it's actually here"): a dashed green pin. */
  ghost?: { x: number; y: number; label?: string } | null;
  /** Zoom with the mouse wheel (the editor; on the students' page the wheel scrolls the page). */
  wheelZoom?: boolean;
  /**
   * Drawn over the plan image, under the pins (the campus layer on floor 1),
   * given the plan pixels per screen pixel. It replaces the plain block letters.
   */
  layer?: (k: number) => ReactNode;
  /**
   * The students' map: while zoomed out, only the important pins (the place,
   * marked ones, entrances) are drawn, so 400 pins don't cover the plan.
   */
  declutter?: boolean;
  /** The points are still loading: the mascot waits over the plan. */
  loading?: boolean;
  /** More buttons under the zoom buttons (full screen). */
  controls?: ReactNode;
  /** Walks on this floor (plan pixels): drawn like the floor-1 route, under the pins. */
  paths?: { x: number; y: number }[][];
  className?: string;
  /** No "Zoom in to see rooms" note (Barys is showing the way in that spot). */
  noZoomHint?: boolean;
}

/** Zoomed out further than this (plan pixels per screen pixel), small pins are hidden. */
const DECLUTTER_K = 4.5;

export function FloorPlan({
  floor, points, highlight = [], secondary = [], dimOthers = false, selectedId, reported = {}, block, focus, onPointClick, onPlanClick, picking,
  onPointMove, draft, onDraftMove, ghost, wheelZoom, layer, declutter = false, loading = false, controls, paths, className,
  cooperative = false, noZoomHint = false,
}: FloorPlanProps) {
  const { t } = useLocale();
  const dark = useTheme().resolved === "dark";
  const darkFilter = `plan-dark-${useId().replace(/:/g, "")}`;
  const plan = FLOORS[floor];
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 300 });
  const [view, setView] = useState<View>({ x: 0, y: 0, w: plan.w });
  const [dragPos, setDragPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const gesture = useRef<{ kind: "pan" | "point" | "tap"; id?: string; sx: number; sy: number; view: View; moved: boolean } | null>(null);
  // "Use two fingers to move the map": shown briefly after a one-finger drag (cooperative).
  const [twoFingerHint, setTwoFingerHint] = useState(false);
  const hintTimer = useRef<number | undefined>(undefined);
  const showTwoFingerHint = useCallback(() => {
    setTwoFingerHint(true);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setTwoFingerHint(false), 1500);
  }, []);
  useEffect(() => () => window.clearTimeout(hintTimer.current), []);

  // Cooperative: the browser scrolls the page for one finger; with two fingers
  // on the plan it must not (scroll or zoom the page), so the plan gets them.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !cooperative) return;
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length >= 2 && e.cancelable) e.preventDefault();
    };
    svg.addEventListener("touchstart", onTouch, { passive: false });
    svg.addEventListener("touchmove", onTouch, { passive: false });
    return () => {
      svg.removeEventListener("touchstart", onTouch);
      svg.removeEventListener("touchmove", onTouch);
    };
  }, [cooperative]);
  // Fingers on the plan (pinch zoom) and the last tap (double-tap zoom).
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; at: { x: number; y: number }; view0: View } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const [loadedImage, setLoadedImage] = useState<string>();

  // An SVG <image> from the browser cache can finish before React listens to
  // its load event (opening Maps a second time from the menu), which left
  // "Loading the map…" on for good. An HTML image of the same file says
  // whether it is already there, and its events are reliable.
  useEffect(() => {
    const src = plan.image;
    const img = new Image();
    const done = () => setLoadedImage(src);
    img.onload = done;
    img.onerror = done;
    img.src = src;
    if (img.complete) done();
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [plan.image]);

  const aspect = size.h / size.w;
  const vh = view.w * aspect;
  /** Plan pixels per screen pixel: keeps pins and labels the same size on screen. */
  const k = view.w / size.w;

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width || 1, h: e.contentRect.height || 1 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    const w = Math.max(plan.w, plan.h / aspect);
    setView({ x: (plan.w - w) / 2, y: plan.h / 2 - (w * aspect) / 2, w });
  }, [plan.w, plan.h, aspect]);

  const lookAt = useCallback(
    (x: number, y: number, w = 1500) => {
      const width = Math.min(Math.max(w, 600), plan.w);
      setView({ x: x - width / 2, y: y - (width * aspect) / 2, w: width });
    },
    [plan.w, aspect],
  );

  /**
   * The first view: the whole plan in a wide box; in a tall one (a phone) the
   * plan's full height, so it isn't a thin strip, around the middle of the
   * building (drag sideways for the rest; the fit button shows everything).
   */
  const start = useCallback(() => {
    if (aspect <= 0.6) return fit();
    const w = Math.min(plan.w, (plan.h / aspect) * 1.05);
    setView({ x: Math.min(Math.max(plan.w * 0.42 - w / 2, 0), plan.w - w), y: plan.h / 2 - (w * aspect) / 2, w });
  }, [aspect, fit, plan.w, plan.h]);

  // A new floor, a new place to look at, or a resized box: frame it again.
  const focusKey = focus ? `${focus.key}@${floor}` : `fit@${floor}`;
  useEffect(() => {
    if (focus) lookAt(focus.x, focus.y, focus.w);
    else start();
    // Only when what we look at changes (or the box's shape), not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, aspect]);

  const clampW = useCallback((w: number) => Math.min(Math.max(w, 300), plan.w * 1.4), [plan.w]);
  const zoom = useCallback(
    (factor: number, cx?: number, cy?: number) =>
      setView((v) => {
        const w = clampW(v.w * factor);
        const px = cx ?? v.x + v.w / 2;
        const py = cy ?? v.y + (v.w * aspect) / 2;
        const f = w / v.w;
        return { w, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
      }),
    [clampW, aspect],
  );

  /** A screen point in plan pixels for a given view (pinch math: the view changes meanwhile). */
  const planAt = (v: View, clientX: number, clientY: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    const s = v.w / size.w;
    return { x: v.x + (clientX - r.left) * s, y: v.y + (clientY - r.top) * s };
  };

  const toPlan = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: Math.round(p.x), y: Math.round(p.y) };
  };
  const clampToPlan = (p: { x: number; y: number }) => ({
    x: Math.min(Math.max(p.x, 0), plan.w),
    y: Math.min(Math.max(p.y, 0), plan.h),
  });

  // The wheel zooms only where asked (a trackpad pinch, sent as ctrl+wheel,
  // always does), and must not scroll the page meanwhile.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!wheelZoom && !e.ctrlKey) return;
      e.preventDefault();
      const p = toPlan(e.clientX, e.clientY);
      zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, p.x, p.y);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [wheelZoom, zoom]);

  /** Can this pin be dragged? The selected point (editor), or the new unsaved one. */
  const draggable = (id: string) => (id === DRAFT ? Boolean(onDraftMove) : Boolean(onPointMove) && id === selectedId);

  // Every finger is counted before anything else handles it: two fingers = pinch.
  const onAnyDown = (e: ReactPointerEvent) => {
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size !== 2) return;
    const [a, b] = [...touches.current.values()];
    pinch.current = { d0: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, at: planAt(view, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2), view0: view };
    gesture.current = null;
    setDragPos(null);
    svgRef.current?.setPointerCapture?.(e.pointerId);
  };
  const onAnyUp = (e: ReactPointerEvent) => {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
  };

  const onDown = (e: ReactPointerEvent, id?: string) => {
    if (e.button !== 0 || touches.current.size > 1) return;
    // One finger on a plan inside the page: a tap picks, a drag is the page's scroll.
    const oneFinger = cooperative && e.pointerType === "touch";
    const kind = id && draggable(id) ? "point" : oneFinger ? "tap" : "pan";
    gesture.current = { kind, id, sx: e.clientX, sy: e.clientY, view, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    e.stopPropagation();
  };
  const onMove = (e: ReactPointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pz = pinch.current;
    if (pz && touches.current.size >= 2) {
      const [a, b] = [...touches.current.values()];
      const w = clampW(pz.view0.w * (pz.d0 / (Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1)));
      const r = boxRef.current!.getBoundingClientRect();
      const s = w / size.w;
      // The plan spot that was between the fingers stays between them.
      setView({ w, x: pz.at.x - ((a!.x + b!.x) / 2 - r.left) * s, y: pz.at.y - ((a!.y + b!.y) / 2 - r.top) * s });
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) < 4) return;
    if (g.kind === "tap") {
      // Not a tap after all: the page scrolls (the browser), the plan stays.
      if (!g.moved && Math.hypot(dx, dy) > 10) {
        g.moved = true;
        showTwoFingerHint();
      }
      return;
    }
    g.moved = true;
    if (g.kind === "point" && g.id) {
      setDragPos({ id: g.id, ...clampToPlan(toPlan(e.clientX, e.clientY)) });
    } else {
      setView({ ...g.view, x: g.view.x - dx * k, y: g.view.y - dy * k });
    }
  };
  const onUp = (e: ReactPointerEvent, point?: MapPoint) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    e.stopPropagation();
    if (g.moved) {
      if (g.kind === "point" && g.id) {
        const at = clampToPlan(toPlan(e.clientX, e.clientY));
        if (g.id === DRAFT) onDraftMove?.(at.x, at.y);
        else if (point) onPointMove?.(point, at.x, at.y);
      }
      setDragPos(null);
      return;
    }
    // A double tap on the plan zooms in there (touch screens).
    if (!point && e.pointerType === "touch") {
      const now = Date.now();
      const last = lastTap.current;
      if (last && now - last.t < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) {
        lastTap.current = null;
        const p = toPlan(e.clientX, e.clientY);
        zoom(1 / 2, p.x, p.y);
        return;
      }
      lastTap.current = { t: now, x: e.clientX, y: e.clientY };
    }
    // While picking a spot (adding a point), a click on top of a point picks
    // that spot too; it must never select (and so change) the point under it.
    if (point && !picking) onPointClick?.(point);
    else if (g.id !== DRAFT && onPlanClick) {
      const p = toPlan(e.clientX, e.clientY);
      if (p.x >= 0 && p.y >= 0 && p.x <= plan.w && p.y <= plan.h) onPlanClick(p.x, p.y);
    }
  };

  const hl = new Set(highlight);
  const sec = new Set(secondary);
  // Zoomed out on the students' map: only the pins that matter.
  const sparse = declutter && k > DECLUTTER_K;
  const allOnFloor = points.filter((p) => p.floor === floor);
  const onFloor = sparse ? allOnFloor.filter((p) => hl.has(p.id) || sec.has(p.id) || p.id === selectedId || p.type === "entrance") : allOnFloor;
  const hidden = allOnFloor.length - onFloor.length;
  const small = size.w < 520;
  const waiting = loading || loadedImage !== plan.image;
  const top = (p: MapPoint) => Number(hl.has(p.id) || sec.has(p.id) || p.id === selectedId);
  // Highlighted and selected points last, so they are drawn on top.
  const ordered = [...onFloor].sort((a, b) => top(a) - top(b));
  const showCodes = k < 1.6;
  const pulse = !reducedMotion();
  // Where each big pin's name goes. Pins of one place sit close together (the
  // library's study rooms), and names drawn blindly piled up: each name goes
  // above its pin, else below, else (both taken by a name or a pin) it is left
  // out (the pin stays, and a tap still opens it). The same name only once
  // (the medical center's two pins). Highlighted pins first, top to bottom.
  const nameSpot = new Map<string, number>(); // point id -> text baseline y
  {
    const big = [...onFloor.filter((p) => hl.has(p.id)), ...onFloor.filter((p) => !hl.has(p.id) && sec.has(p.id))];
    const at = (p: MapPoint) => (dragPos?.id === p.id ? dragPos : p);
    type Box = { x1: number; y1: number; x2: number; y2: number; id?: string };
    const taken: Box[] = big.map((p) => {
      const q = at(p);
      const pr = (hl.has(p.id) ? 9 : 8) * k;
      return { x1: q.x - pr, y1: q.y - pr, x2: q.x + pr, y2: q.y + pr, id: p.id };
    });
    const seen = new Set<string>();
    // Zoomed far out, several pins of one place (the library's rooms) are a
    // dot or two: the place's own outline and tag name it, the room names
    // would only cover the plan. Zooming in brings them back.
    const crowd = sparse && onFloor.filter((p) => hl.has(p.id)).length > 1;
    for (const p of crowd ? big.filter((q) => !hl.has(q.id)) : big) {
      const name = pointLabel(p, t);
      if (seen.has(name)) continue;
      seen.add(name);
      const q = at(p);
      const size = (hl.has(p.id) ? 14 : 12) * k;
      const half = (name.length * size * 0.56) / 2;
      for (const y of [q.y - 16 * k, q.y + 16 * k + size * 0.8]) {
        const box = { x1: q.x - half, y1: y - size * 0.85, x2: q.x + half, y2: y + size * 0.3 };
        const clash = taken.some((o) => o.id !== p.id && o.x1 < box.x2 && box.x1 < o.x2 && o.y1 < box.y2 && box.y1 < o.y2);
        if (!clash) {
          taken.push(box);
          nameSpot.set(p.id, y);
          break;
        }
      }
    }
  }
  const label = (x: number, y: number, text: string, size = 13, color = "#1e2151") => (
    <text
      x={x} y={y} fontSize={size * k} fontWeight="700" textAnchor="middle" fill={color}
      stroke="#fff" strokeWidth={3.5 * k} paintOrder="stroke" style={{ pointerEvents: "none" }}
    >
      {text}
    </text>
  );
  const draftAt = draft ? (dragPos?.id === DRAFT ? dragPos : draft) : null;

  return (
    <div ref={boxRef} className={cn("relative overflow-hidden rounded-2xl border border-border/60 bg-white dark:bg-[#1c2038]", className)}>
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${vh}`}
        className={cn(
          "block h-full w-full select-none",
          // Cooperative: the browser may scroll the page with one finger (pan-x/pan-y);
          // never zoom the page itself (two fingers are the plan's, see the touch listener).
          cooperative ? "touch-pan-x touch-pan-y" : "touch-none",
          picking ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing",
        )}
        onPointerDownCapture={onAnyDown}
        onPointerDown={(e) => onDown(e)}
        onPointerMove={onMove}
        onPointerUp={(e) => onUp(e)}
        onPointerUpCapture={onAnyUp}
        onPointerCancelCapture={(e) => {
          // The browser took a one-finger drag to scroll the page (cooperative).
          if (gesture.current?.kind === "tap" && touches.current.size < 2) showTwoFingerHint();
          onAnyUp(e);
          gesture.current = null;
          setDragPos(null);
        }}
        role={layer ? "group" : "img"}
        aria-label={t("mapsFloorTab").replace("{floor}", floor)}
      >
        {/* Dark theme: the white paper turns dark navy and the lines light, so the
            plan doesn't glare (pins, route and block tints are drawn on top, unchanged). */}
        <defs>
          <filter id={darkFilter} colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="-0.737 0 0 0 0.847  0 -0.734 0 0 0.859  0 0 -0.69 0 0.91  0 0 0 1 0"
            />
          </filter>
        </defs>
        <image
          href={plan.image} x="0" y="0" width={plan.w} height={plan.h}
          filter={dark ? `url(#${darkFilter})` : undefined}
          onLoad={() => setLoadedImage(plan.image)}
          onError={() => setLoadedImage(plan.image)}
        />

        {layer?.(k)}

        {paths?.filter((path) => path.length > 1).map((path, i) => (
          <g key={i} pointerEvents="none">
            <polyline points={path.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#fff" strokeWidth={6 * k} strokeLinejoin="round" strokeLinecap="round" />
            <polyline
              points={path.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="var(--color-accent)" strokeWidth={3.5 * k}
              strokeDasharray={`${7 * k} ${5 * k}`} strokeLinejoin="round" strokeLinecap="round"
            />
          </g>
        ))}

        {!layer && PLAN_BLOCKS.map((b, i) => (
          <g key={i} style={{ pointerEvents: "none" }}>
            {block === b.block && (
              <circle cx={b.x} cy={b.y} r={Math.max(60, 26 * k)} fill="var(--color-accent)" fillOpacity="0.18" stroke="var(--color-accent)" strokeWidth={4 * k} />
            )}
            <circle cx={b.x} cy={b.y} r={Math.max(30, 13 * k)} fill={block === b.block ? "var(--color-accent)" : (COLOR[b.block as SchemeBlock] ?? "#1e2151")} fillOpacity={block === b.block ? 1 : 0.85} />
            <text x={b.x} y={b.y + Math.max(11, 5 * k)} fontSize={Math.max(32, 14 * k)} fontWeight="700" textAnchor="middle" fill="#fff">{b.block}</text>
          </g>
        ))}

        {ordered.map((p) => {
          const pos = dragPos?.id === p.id ? dragPos : p;
          const meta = TYPE_META[p.type];
          const isHl = hl.has(p.id);
          const isSec = !isHl && sec.has(p.id);
          const isSel = p.id === selectedId;
          const reports = reported[p.id] ?? 0;
          const r = (isHl ? 9 : isSec ? 8 : small ? 4.5 : 5.5) * k;
          const name = pointLabel(p, t);
          const nameY = nameSpot.get(p.id);
          return (
            <g
              key={p.id}
              data-point={p.id}
              onPointerDown={(e) => onDown(e, p.id)}
              onPointerUp={(e) => onUp(e, p)}
              className={onPointClick ? "cursor-pointer" : undefined}
              style={draggable(p.id) ? { cursor: "move" } : undefined}
              opacity={dimOthers && !isHl && !isSec && !isSel ? 0.3 : undefined}
            >
              <title>{name}</title>
              {isHl && pulse && (
                <circle cx={pos.x} cy={pos.y} r={r} fill="none" stroke="var(--color-accent)" strokeWidth={3 * k}>
                  <animate attributeName="r" values={`${r};${r * 3}`} dur="1.6s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.9;0" dur="1.6s" repeatCount="indefinite" />
                </circle>
              )}
              {isSec && <circle cx={pos.x} cy={pos.y} r={r + 5 * k} fill={meta.color} fillOpacity="0.18" stroke={meta.color} strokeWidth={2.5 * k} />}
              {reports > 0 && (
                <circle cx={pos.x} cy={pos.y} r={14 * k} fill="#dc2626" fillOpacity="0.15" stroke="#dc2626" strokeWidth={3 * k} />
              )}
              {isSel && <circle cx={pos.x} cy={pos.y} r={12 * k} fill="none" stroke="var(--color-brand)" strokeWidth={3 * k} strokeDasharray={`${4 * k} ${3 * k}`} />}
              {/* A bigger invisible target, easier to tap and drag. */}
              <circle cx={pos.x} cy={pos.y} r={Math.max(r, 12 * k)} fill="transparent" />
              <circle cx={pos.x} cy={pos.y} r={r} fill={isHl ? "var(--color-accent)" : meta.color} stroke="#fff" strokeWidth={2 * k} />
              {reports > 0 && (
                <g style={{ pointerEvents: "none" }}>
                  <circle cx={pos.x + 12 * k} cy={pos.y - 12 * k} r={8 * k} fill="#dc2626" stroke="#fff" strokeWidth={1.5 * k} />
                  <text x={pos.x + 12 * k} y={pos.y - 8.5 * k} fontSize={10 * k} fontWeight="700" textAnchor="middle" fill="#fff">{reports}</text>
                </g>
              )}
              {nameY !== undefined
                ? label(pos.x, nameY, name, isHl ? 14 : 12, isHl ? "#1e2151" : meta.color)
                : !isHl && !isSec && showCodes && p.code
                  ? label(pos.x, pos.y - 9 * k, p.code, 11, meta.color)
                  : null}
            </g>
          );
        })}

        {ghost && (
          <g style={{ pointerEvents: "none" }}>
            <circle cx={ghost.x} cy={ghost.y} r={16 * k} fill="#16a34a" fillOpacity="0.15" stroke="#16a34a" strokeWidth={3 * k} strokeDasharray={`${5 * k} ${4 * k}`} />
            <circle cx={ghost.x} cy={ghost.y} r={6 * k} fill="#16a34a" stroke="#fff" strokeWidth={2 * k} />
            {ghost.label ? label(ghost.x, ghost.y + 30 * k, ghost.label, 12, "#15803d") : null}
          </g>
        )}

        {draftAt && (
          <g data-point={DRAFT} onPointerDown={(e) => onDown(e, DRAFT)} onPointerUp={(e) => onUp(e)} style={onDraftMove ? { cursor: "move" } : undefined}>
            <circle cx={draftAt.x} cy={draftAt.y} r={14 * k} fill="var(--color-brand)" fillOpacity="0.12" stroke="var(--color-brand)" strokeWidth={2 * k} strokeDasharray={`${4 * k} ${3 * k}`} />
            <circle cx={draftAt.x} cy={draftAt.y} r={8 * k} fill="var(--color-brand)" stroke="#fff" strokeWidth={2 * k} />
          </g>
        )}
      </svg>

      {cooperative && twoFingerHint && !waiting ? (
        <div className="pointer-events-none absolute inset-0 z-[8] flex items-center justify-center bg-black/35 p-6" role="status">
          <p className="rounded-xl bg-black/70 px-4 py-2 text-center text-sm font-semibold text-white">{t("mapsTwoFingers")}</p>
        </div>
      ) : null}

      {sparse && hidden > 0 && !waiting && !noZoomHint ? (
        <p className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-surface/95 px-3 py-1 text-[11px] font-semibold text-label shadow-sm">
          {t("mapsZoomForPins")}
        </p>
      ) : null}

      {/* Barys waits while the plan image or the pins load. */}
      {waiting ? (
        <div className="absolute inset-0 z-[6] flex flex-col items-center justify-center gap-2 bg-background-2" role="status">
          <div className="absolute inset-3 rounded-xl bg-surface/60 motion-safe:animate-pulse" aria-hidden />
          <div className="relative flex flex-col items-center gap-2">
            <Mascot mood="think" size="md" />
            <p className="text-sm font-semibold text-label">{t("mapsLoadingMap")}</p>
          </div>
        </div>
      ) : null}

      <div className="absolute right-2 top-2 z-[7] flex flex-col gap-1">
        {/* + and − only with a mouse: touch screens pinch, and four buttons covered the plan. */}
        {[
          { label: t("mapsZoomIn"), icon: Plus, run: () => zoom(1 / 1.4), touch: false },
          { label: t("mapsZoomOut"), icon: Minus, run: () => zoom(1.4), touch: false },
          { label: t("mapsZoomFit"), icon: Maximize2, run: fit, touch: true },
        ].map(({ label: l, icon: Icon, run, touch }) => (
          <button
            key={l}
            type="button"
            onClick={run}
            aria-label={l}
            title={l}
            className={cn(!touch && "[@media(pointer:coarse)]:hidden", "tap relative flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-primary shadow-sm hover:bg-background-2")}
          >
            <Icon className="h-4 w-4" />
          </button>
        ))}
        {controls}
      </div>
    </div>
  );
}
