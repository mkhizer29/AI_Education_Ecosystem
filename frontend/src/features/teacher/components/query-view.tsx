"use client";

import type { ReactNode } from "react";

import type { Query } from "../lib/use-api-query";
import { ApiNotice } from "./api-notice";
import { SkeletonRows } from "./skeleton";

/** Renders loading / error / success for a `useApiQuery` result. */
export function QueryView<T>({
  query,
  subject,
  allowPreview = false,
  loading,
  compact,
  children,
}: {
  query: Query<T>;
  subject?: string;
  allowPreview?: boolean;
  loading?: ReactNode;
  compact?: boolean;
  children: (data: T, isSample: boolean) => ReactNode;
}) {
  switch (query.status) {
    case "idle":
      return null;
    case "loading":
      return <>{loading ?? <SkeletonRows label={subject ? `Loading ${subject}` : "Loading"} />}</>;
    case "error":
      return (
        <ApiNotice
          problem={query.problem}
          subject={subject}
          onRetry={query.reload}
          allowPreview={allowPreview}
          compact={compact}
        />
      );
    case "success":
      return <>{children(query.data, query.isSample)}</>;
  }
}
