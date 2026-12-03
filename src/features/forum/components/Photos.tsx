import { deletePhoto, MAX_ORIGINAL_PHOTO_BYTES, MAX_PHOTO_BYTES, MAX_PHOTOS, PHOTO_TYPES } from "@/features/forum/api";
import { useLocale } from "@/i18n/LocaleContext";
import type { TranslationKey } from "@/i18n/translations";
import { ChevronLeft, ChevronRight, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Splits chosen files into ones that may be uploaded and the reason the rest can't. */
export function checkPhotos(files: File[], room: number): { ok: File[]; problem?: TranslationKey } {
  const ok: File[] = [];
  let problem: TranslationKey | undefined;
  for (const f of files) {
    if (!PHOTO_TYPES.includes(f.type)) problem = "photoWrongType";
    // Photos are shrunk before upload; GIFs aren't, so they must already be small.
    else if (f.size > (f.type === "image/gif" ? MAX_PHOTO_BYTES : MAX_ORIGINAL_PHOTO_BYTES)) problem = "photoTooBig";
    else if (ok.length >= room) problem = "photoTooMany";
    else ok.push(f);
  }
  return { ok, problem };
}

/** The "add photo" tile: opens the file picker (several files at once). */
export function AddPhotoButton({ onFiles, disabled, small }: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  /** A small "Photo" button (the answer form) instead of the square tile. */
  small?: boolean;
}) {
  const { t } = useLocale();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={
          small
            ? "inline-flex h-10 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-semibold text-label transition-colors hover:border-primary hover:text-primary disabled:pointer-events-none disabled:opacity-50"
            : "flex aspect-square w-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border text-label transition-colors hover:border-primary hover:text-primary disabled:pointer-events-none disabled:opacity-50"
        }
      >
        <ImagePlus className="h-5 w-5" aria-hidden />
        <span className={small ? undefined : "text-[10px] font-semibold"}>{t(small ? "photosShort" : "photoAdd")}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(",")}
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </>
  );
}

/** A photo tile with a remove button. */
export function PhotoThumb({ src, onRemove, label }: { src: string; onRemove?: () => void; label: string }) {
  const { t } = useLocale();
  return (
    <div className="relative aspect-square w-20 overflow-hidden rounded-xl border border-border/60 bg-background-2">
      <img src={src} alt={label} loading="lazy" decoding="async" className="h-full w-full object-cover" />
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("photoRemove")}
          className="absolute right-1 top-1 rounded-full bg-brand/80 p-0.5 text-white hover:bg-brand"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}

/** A new post: photos chosen on this device, uploaded after the post is published. */
export function PhotoPicker({
  files,
  onChange,
  max = MAX_PHOTOS,
  compact = false,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  max?: number;
  /** The answer form: no heading or hint, a small "Photo" button (problems are still shown). */
  compact?: boolean;
}) {
  const { t } = useLocale();
  const [problem, setProblem] = useState<TranslationKey>();
  // Previews of local files; freed when they're no longer shown.
  const [previews, setPreviews] = useState<string[]>([]);
  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  return (
    <div className="space-y-1.5">
      {compact ? null : <p className="text-sm font-medium text-label">{t("photosLabel")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {previews.map((src, i) => (
          <PhotoThumb key={src} src={src} label={files[i]?.name ?? ""} onRemove={() => onChange(files.filter((_, j) => j !== i))} />
        ))}
        {files.length < max ? (
          <AddPhotoButton
            small={compact}
            onFiles={(chosen) => {
              const { ok, problem } = checkPhotos(chosen, max - files.length);
              setProblem(problem);
              if (ok.length) onChange([...files, ...ok]);
            }}
          />
        ) : null}
      </div>
      {problem ? (
        <p className="text-xs text-error">{t(problem).replace("{n}", String(max))}</p>
      ) : compact ? null : (
        <p className="text-xs text-label">{t("photosHint").replace("{n}", String(max))}</p>
      )}
    </div>
  );
}

/**
 * Editing a post's photos: removing or adding one takes effect at once (not
 * with "Save"), so the list always shows what is stored. onChanged reloads
 * the post.
 */
export function PhotoEditor({
  photos,
  max,
  upload,
  onChanged,
}: {
  photos: { id: string; url: string }[];
  max: number;
  upload: (file: File) => Promise<unknown>;
  onChanged: () => Promise<unknown>;
}) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<TranslationKey>();

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    try {
      await task();
    } catch {
      setProblem("postActionFailed");
    } finally {
      await onChanged();
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-label">{t("photosLabel")}</p>
      <div className="flex flex-wrap gap-2">
        {photos.map((p) => (
          <PhotoThumb key={p.id} src={p.url} label="" onRemove={busy ? undefined : () => void run(() => deletePhoto(p.id))} />
        ))}
        {photos.length < max ? (
          <AddPhotoButton
            disabled={busy}
            onFiles={(chosen) => {
              const { ok, problem } = checkPhotos(chosen, max - photos.length);
              setProblem(problem);
              if (ok.length)
                void run(async () => {
                  for (const f of ok) await upload(f);
                });
            }}
          />
        ) : null}
      </div>
      {problem ? (
        <p className="text-xs text-error">{t(problem).replace("{n}", String(max))}</p>
      ) : (
        <p className="text-xs text-label">{t("photosEditHint")}</p>
      )}
    </div>
  );
}

/** A photo to show; a caption (place photos) is the image's text and is shown full size. */
export interface GalleryPhoto {
  id: string;
  url: string;
  caption?: string;
}

/** A post's photos as a grid (small: for answers); a click opens them full size. */
export function PhotoGallery({ photos, small = false }: { photos: GalleryPhoto[]; small?: boolean }) {
  const { t } = useLocale();
  const [open, setOpen] = useState<number | null>(null);
  if (photos.length === 0) return null;
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setOpen(i)}
            aria-label={p.caption || `${t("photoOpen")} ${i + 1}`}
            title={p.caption || undefined}
            className={
              small
                ? "h-20 w-20 overflow-hidden rounded-lg border border-border/60 bg-background-2 transition-opacity hover:opacity-90"
                : "h-28 w-28 overflow-hidden rounded-xl border border-border/60 bg-background-2 transition-opacity hover:opacity-90 sm:h-32 sm:w-32"
            }
          >
            <img src={p.url} alt="" loading="lazy" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {open !== null ? <Lightbox photos={photos} start={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

export function Lightbox({ photos, start, onClose }: { photos: GalleryPhoto[]; start: number; onClose: () => void }) {
  const { t } = useLocale();
  // Follow the photo by id: a live list (admin panel) may lose or reorder photos while it is open.
  const [currentId, setCurrentId] = useState(photos[start]?.id);
  const lastIndex = useRef(start);
  let i = photos.findIndex((p) => p.id === currentId);
  if (i < 0) i = Math.max(0, Math.min(lastIndex.current, photos.length - 1));
  lastIndex.current = i;
  const go = (by: number) => {
    if (photos.length > 0) setCurrentId(photos[(i + by + photos.length) % photos.length]!.id);
  };
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => {
    if (photos.length === 0) onClose();
  }, [photos.length, onClose]);
  useEffect(() => {
    // Captured first and stopped: while the viewer is open, its keys belong to it
    // (the map editor would otherwise also nudge the selected point with ←/→,
    // and Esc would also close the mascot chat or the editor's selection).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") goRef.current(1);
      else if (e.key === "ArrowLeft") goRef.current(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const photo = photos[i];
  if (!photo) return null;

  // On <body>: the page area is its own layer (page transitions) and would trap it.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t("photoOpen")}
      onClick={onClose}
    >
      <figure className="flex max-h-full max-w-full flex-col items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <img
          src={photo.url}
          alt={photo.caption ?? ""}
          className={`${photo.caption ? "max-h-[70dvh]" : "max-h-[85dvh]"} max-w-full rounded-lg object-contain shadow-2xl`}
        />
        {photo.caption ? (
          // A long caption (up to 200 letters, maybe without spaces) wraps and scrolls instead of leaving the screen.
          <figcaption className="max-h-[12dvh] w-full max-w-xl overflow-y-auto px-10 text-center text-sm text-white/90 [overflow-wrap:anywhere]">
            {photo.caption}
          </figcaption>
        ) : null}
      </figure>
      <button
        type="button"
        onClick={onClose}
        aria-label={t("close")}
        className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
      >
        <X className="h-5 w-5" />
      </button>
      {photos.length > 1 ? (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              go(-1);
            }}
            aria-label={t("photoPrevious")}
            className="absolute left-3 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              go(1);
            }}
            aria-label={t("photoNext")}
            className="absolute right-3 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
          <p className="absolute bottom-4 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white">
            {i + 1} / {photos.length}
          </p>
        </>
      ) : null}
    </div>,
    document.body,
  );
}
