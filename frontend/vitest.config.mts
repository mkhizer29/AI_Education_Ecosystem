import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// Unit/component tests for frontend logic (e.g. student voice features). Run: npm test
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts"],
    restoreMocks: true,
  },
});
