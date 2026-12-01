import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    // Los tests de integración comparten base de test y Redis: se ejecutan en serie.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
