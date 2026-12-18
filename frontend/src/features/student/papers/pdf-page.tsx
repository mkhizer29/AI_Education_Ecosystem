"use client";

import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";

import type { PaperQuestion } from "@/lib/api/types";

type PdfJs = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfJs> | null = null;

/** pdf.js is large: load it (and its worker) only when a PDF paper is opened. */
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();
    return pdfjs;
  });
  return pdfjsPromise;
}

export type PdfState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; doc: PDFDocumentProxy };

/** Download and open a PDF once per URL. */
export function usePdfDocument(url: string): PdfState {
  const [state, setState] = useState<{ url: string; value: PdfState } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let doc: PDFDocumentProxy | null = null;
    loadPdfJs()
      .then((pdfjs) => pdfjs.getDocument({ url, withCredentials: false }).promise)
      .then(
        (loaded) => {
          doc = loaded;
          if (!cancelled) setState({ url, value: { status: "ready", doc: loaded } });
        },
        (err: unknown) => {
          if (cancelled) return;
          const message = err instanceof Error ? err.message : String(err);
          setState({ url, value: { status: "error", message } });
        },
      );
    return () => {
      cancelled = true;
      void doc?.destroy();
    };
  }, [url]);

  return state && state.url === url ? state.value : { status: "loading" };
}

/** Width available to the page, so 100% zoom means "fit to width". */
export function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/**
 * One PDF page drawn on a canvas at `zoom`% of the available width, sharp on high-DPI screens.
 * The focused question's region is outlined on top.
 */
export function PdfPage({
  doc,
  pageNumber,
  zoom,
  availableWidth,
  focus,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  availableWidth: number;
  focus: PaperQuestion | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (availableWidth <= 0) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = ((availableWidth / base.width) * zoom) / 100;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        setSize({ width: viewport.width, height: viewport.height });
        task = page.render({
          canvas,
          viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        });
        await task.promise;
        if (!cancelled) setFailed(null);
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        if (!cancelled && name !== "RenderingCancelledException") {
          setFailed(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNumber, zoom, availableWidth]);

  const region = focus?.page === pageNumber ? focus.region : null;
  return (
    <div
      className="relative mx-auto bg-white shadow-lift ring-1 ring-black/5"
      style={size ? { width: size.width, height: size.height } : { width: "100%", aspectRatio: "1 / 1.414" }}
    >
      <canvas
        ref={canvasRef}
        aria-label={`Page ${pageNumber} of the paper`}
        role="img"
        style={size ? { width: size.width, height: size.height } : undefined}
        className="block"
      />
      {region && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-2 rounded-lg border-2 border-brand-500/70 bg-brand-500/5"
          style={{ top: `${region.top * 100}%`, height: `${(region.bottom - region.top) * 100}%` }}
        />
      )}
      {failed && (
        <p role="alert" className="absolute inset-x-4 top-4 rounded-lg bg-red-50 p-3 text-sm text-red-900">
          This page could not be drawn: {failed}
        </p>
      )}
    </div>
  );
}
