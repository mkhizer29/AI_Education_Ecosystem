import { ApiError } from "@/lib/api/client";

/** A UI-friendly classification of any failed API call. */
export type ApiProblemKind =
  | "not_implemented" // 501: contract exists, behaviour delivered by a later Linear issue
  | "ai_not_configured" // 503: provider keys missing in .env
  | "network" // backend unreachable
  | "validation" // 422: invalid input
  | "not_found" // 404
  | "conflict" // 409: e.g. results not ready yet, or already processing
  | "unavailable" // 503 service_unavailable / other temporary failures
  | "server"; // anything else

export type FieldProblem = { field: string; message: string };

export type ApiProblem = {
  kind: ApiProblemKind;
  status: number;
  title: string;
  message: string;
  /** For `not_implemented`: the Linear issue (e.g. "P07") and its owner. */
  issue?: string;
  owner?: string;
  /** For `ai_not_configured`: env vars to set. */
  variables?: string[];
  /** For `validation`: per-field messages (field = last meaningful `loc` segment path). */
  fieldErrors?: FieldProblem[];
  /** For `conflict` / `unavailable`: the server's `details.reason` (e.g. "not_ready"). */
  reason?: string;
  /** For `unavailable`: seconds to wait before retrying (free-tier rate limit). */
  retryAfterSeconds?: number;
  /** For `server`: code that finds this failure in the backend log. */
  requestId?: string;
};

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function fieldErrorsFrom(details: Record<string, unknown> | null): FieldProblem[] {
  const errors = details?.errors;
  if (!Array.isArray(errors)) return [];
  return errors.map((raw) => {
    const e = raw as { loc?: unknown[]; msg?: string };
    const loc = (e.loc ?? []).filter((part) => !["body", "query", "path"].includes(String(part)));
    return { field: loc.map(String).join(".") || "request", message: e.msg ?? "Invalid value" };
  });
}

export function toProblem(error: unknown): ApiProblem {
  if (!(error instanceof ApiError)) {
    return {
      kind: "server",
      status: 0,
      title: "Something went wrong",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  const details = error.details;
  switch (error.code) {
    case "not_implemented":
      return {
        kind: "not_implemented",
        status: error.status,
        title: "Coming soon",
        message: error.message,
        issue: asString(details?.issue),
        owner: asString(details?.owner),
      };
    case "ai_not_configured":
      return {
        kind: "ai_not_configured",
        status: error.status,
        title: "AI provider not configured",
        message: error.message,
        variables: Array.isArray(details?.variables) ? details.variables.map(String) : undefined,
      };
    case "network_error":
      return {
        kind: "network",
        status: 0,
        title: "Can't reach the backend",
        message: error.message,
      };
    case "validation_error":
      return {
        kind: "validation",
        status: error.status,
        title: "Please check the highlighted fields",
        message: error.message,
        fieldErrors: fieldErrorsFrom(details),
      };
    case "not_found":
      return { kind: "not_found", status: error.status, title: "Not found", message: error.message };
    case "conflict":
      return {
        kind: "conflict",
        status: error.status,
        title: "Not available yet",
        message: error.message,
        reason: asString(details?.reason),
      };
    case "service_unavailable":
      return {
        kind: "unavailable",
        status: error.status,
        title: "Temporarily unavailable",
        message: error.message,
        reason: asString(details?.reason),
        retryAfterSeconds:
          typeof details?.retry_after_seconds === "number" ? details.retry_after_seconds : undefined,
      };
    default:
      return {
        kind: "server",
        status: error.status,
        title: "Server error",
        message: error.message,
        requestId: error.requestId ?? undefined,
      };
  }
}

/** Short label such as "Arrives with P07 · Khizer". */
export function pendingLabel(problem: Pick<ApiProblem, "issue" | "owner">): string {
  if (!problem.issue) return "Not yet available";
  return `Arrives with ${problem.issue}${problem.owner ? ` · ${problem.owner}` : ""}`;
}
