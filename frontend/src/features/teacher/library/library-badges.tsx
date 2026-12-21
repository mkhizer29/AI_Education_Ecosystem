import { AudioLines, BookMarked, File, FileQuestion, FileText, FileVideo, Presentation, WandSparkles } from "lucide-react";

import type { LabelSource, LibraryCategory, LibraryStatus } from "@/lib/api/types";
import { Badge } from "../components/badge";
import { CATEGORY_NAME, STATUS_LABEL } from "./library-state";

const STATUS_TONE = { uploaded: "neutral", processing: "info", ready: "success", failed: "danger" } as const;

export function LibraryStatusBadge({ status }: { status: LibraryStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** Marks a label chosen by the system from the content, so teachers know they can correct it. */
export function AutoMark({ source }: { source: LabelSource | null | undefined }) {
  if (source !== "auto") return null;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700" title="Detected from the content. You can change it.">
      <WandSparkles className="size-3" aria-hidden />
      Auto
    </span>
  );
}

export function CategoryBadge({ category, source }: { category: LibraryCategory; source: LabelSource }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge tone="brand">{CATEGORY_NAME[category]}</Badge>
      <AutoMark source={source} />
    </span>
  );
}

export function LibraryIcon({ category, contentType }: { category: LibraryCategory; contentType: string }) {
  const props = { className: "size-5", "aria-hidden": true } as const;
  if (category === "recording") return contentType.startsWith("video/") ? <FileVideo {...props} /> : <AudioLines {...props} />;
  if (category === "slides") return <Presentation {...props} />;
  if (category === "worksheet") return <FileQuestion {...props} />;
  if (category === "reference") return <BookMarked {...props} />;
  return category === "notes" ? <FileText {...props} /> : <File {...props} />;
}
