/**
 * Public runtime configuration. `NEXT_PUBLIC_*` values are inlined at build time
 * (see frontend/.env.example). Falls back to the local FastAPI dev server.
 */
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");
