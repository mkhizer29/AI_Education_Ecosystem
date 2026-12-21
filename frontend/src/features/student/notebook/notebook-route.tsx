"use client";

import { useParams } from "next/navigation";

import { NotebookPage } from "./notebook-page";

/** Route entry: `/student/notes/[sessionId]`. */
export function NotebookRoute() {
  const { sessionId } = useParams<{ sessionId: string }>();
  return <NotebookPage key={sessionId} sessionId={sessionId} />;
}
