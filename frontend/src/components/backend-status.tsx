"use client";

import { useEffect, useState } from "react";

import { api, ApiError, unwrap } from "@/lib/api/client";
import type { HealthResponse, QuestionList, TopicDetail } from "@/lib/api/types";
import { API_BASE_URL } from "@/lib/config";
import { DEMO } from "@/lib/demo";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ok"; health: HealthResponse; topic: TopicDetail; questions: QuestionList };

/**
 * Integration smoke check shown on the placeholder pages: calls the real backend from the
 * browser (health + seeded topic + questions) through the shared typed client.
 */
export function BackendStatus() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    const params = { params: { path: { topic_id: DEMO.topicId } } };
    Promise.all([
      unwrap(api.GET("/api/v1/health")),
      unwrap(api.GET("/api/v1/curriculum/topics/{topic_id}", params)),
      unwrap(api.GET("/api/v1/curriculum/topics/{topic_id}/questions", params)),
    ])
      .then(([health, topic, questions]) => {
        if (!cancelled) setState({ kind: "ok", health, topic, questions });
      })
      .catch((err: unknown) => {
        const message = err instanceof ApiError ? err.message : String(err);
        if (!cancelled) setState({ kind: "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="rounded-lg border border-border bg-surface p-4 text-sm">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
        Backend connection
      </h2>
      {state.kind === "loading" && <p className="text-muted">Contacting {API_BASE_URL}…</p>}
      {state.kind === "error" && (
        <p className="text-danger" role="alert">
          {state.message}
        </p>
      )}
      {state.kind === "ok" && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">API</dt>
          <dd>
            {state.health.status} · v{state.health.version} · {state.health.environment}
          </dd>
          <dt className="text-muted">Database</dt>
          <dd>{state.health.database}</dd>
          <dt className="text-muted">AI providers</dt>
          <dd>
            LLM {state.health.ai.llm.configured ? "configured" : "not configured"} · STT{" "}
            {state.health.ai.speech_to_text.configured ? "configured" : "not configured"} · TTS{" "}
            {state.health.ai.text_to_speech.configured ? "configured" : "not configured"}
          </dd>
          <dt className="text-muted">Sample topic</dt>
          <dd>
            {state.topic.name}{" "}
            <span className="text-muted">
              ({state.topic.board.short_name} {state.topic.qualification.name}{" "}
              {state.topic.subject.name})
            </span>
          </dd>
          <dt className="text-muted">Questions</dt>
          <dd>{state.questions.questions.map((q) => q.question_id).join(", ")}</dd>
        </dl>
      )}
    </section>
  );
}
