import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    env: { NODE_ENV: "test" },
    testTimeout: 90_000,
    hookTimeout: 90_000,
  },
});
