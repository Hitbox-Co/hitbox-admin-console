import { FileAudio, FileImage, FileVideo, Film } from "lucide-react";
import { cn } from "@/lib/cn";
import type { RewardItemKind } from "@/lib/types";

const KINDS: { kind: RewardItemKind; icon: typeof FileVideo; label: string }[] = [
  { kind: "VIDEO", icon: FileVideo, label: "Videos" },
  { kind: "AUDIO", icon: FileAudio, label: "Audio" },
  { kind: "GIF", icon: Film, label: "GIFs" },
  { kind: "IMAGE", icon: FileImage, label: "Images" },
];

/**
 * The content mix as icons with counts — "🎬 1 · 🎵 0 · GIF 0 · 🖼 2".
 * Every kind is shown, zeros dimmed, so rows line up in a table.
 */
export function ContentMix({
  counts,
  className,
}: {
  counts: Partial<Record<RewardItemKind, number>> | undefined;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-[12px]", className)}>
      {KINDS.map(({ kind, icon: Icon, label }) => {
        const n = counts?.[kind] ?? 0;
        return (
          <span
            key={kind}
            title={`${n} ${label.toLowerCase()}`}
            className={cn("inline-flex items-center gap-1 tnum", n ? "text-[var(--text-1)]" : "text-[var(--text-3)] opacity-60")}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            <span className="sr-only">{label}</span>
            {n}
          </span>
        );
      })}
    </span>
  );
}
