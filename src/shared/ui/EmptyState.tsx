// An empty list in the admin panel: Barys and one line, not a bare grey
// sentence (on a phone that looked like the page hadn't finished loading).
import { cn } from "@/shared/lib/cn";
import { Mascot } from "@/shared/ui/Mascot";

export function EmptyState({ text, done = false, className }: {
  text: string;
  /** Nothing left to do (a queue checked to the end): Barys is happy. */
  done?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-8 text-center", className)}>
      <Mascot mood={done ? "happy" : "idle"} size="sm" />
      <p className="text-sm font-medium text-label">{text}</p>
    </div>
  );
}
