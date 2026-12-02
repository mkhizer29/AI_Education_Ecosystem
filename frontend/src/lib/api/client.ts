/**
 * Reusable, fully typed API client.
 *
 * Paths, params, request bodies and responses are all type-checked against
 * `schema.d.ts`, which is GENERATED from the backend's Pydantic contracts
 * (`npm run contracts:sync` at the repo root). Never hand-edit schema.d.ts.
 *
 * Usage:
 *   const topic = await unwrap(
 *     api.GET("/api/v1/curriculum/topics/{topic_id}", {
 *       params: { path: { topic_id: "topic_simultaneous_linear_equations" } },
 *     }),
 *   );
 */
import createClient from "openapi-fetch";

import { API_BASE_URL } from "@/lib/config";
import type { paths } from "./schema";
import type { ErrorCode, ErrorResponse } from "./types";

export const api = createClient<paths>({ baseUrl: API_BASE_URL });

/** Thrown by `unwrap` for any non-2xx response or network failure. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | "network_error",
    message: string,
    readonly details: Record<string, unknown> | null = null,
    /** The server's `X-Request-ID`: finds this request in the backend log. */
    readonly requestId: string | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** True when the endpoint exists but its Linear issue has not been implemented yet. */
  get isNotImplemented(): boolean {
    return this.code === "not_implemented";
  }
}

type FetchResult<T> = { data?: T; error?: unknown; response: Response };

function isErrorResponse(value: unknown): value is ErrorResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as ErrorResponse).error?.code === "string"
  );
}

/** Await an `api.*` call and return its data, or throw an `ApiError` with the server's error. */
export async function unwrap<T>(call: Promise<FetchResult<T>>): Promise<T> {
  let result: FetchResult<T>;
  try {
    result = await call;
  } catch (cause) {
    throw new ApiError(
      0,
      "network_error",
      `Could not reach the backend at ${API_BASE_URL}. Is it running?`,
      { cause: String(cause) },
    );
  }
  const { data, error, response } = result;
  const requestId = response.headers?.get("x-request-id") ?? null;
  if (response.ok) {
    return data as T;
  }
  if (isErrorResponse(error)) {
    throw new ApiError(
      response.status,
      error.error.code,
      error.error.message,
      error.error.details ?? null,
      requestId,
    );
  }
  throw new ApiError(response.status, "internal_error", `Request failed (${response.status}).`, null, requestId);
}
