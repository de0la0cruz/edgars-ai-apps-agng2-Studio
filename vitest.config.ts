import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
    },
    environment: "node",
    // The immutable 3.6 MB terminology artifact is intentionally parsed in several suites.
    // Serial files keep the ontology wall-clock benchmark isolated from parser CPU contention.
    fileParallelism: false,
    exclude: [
      ...configDefaults.exclude,
      "packages/aend-product-join-contract/tests/contract.test.ts",
      "packages/program-effect-control/tests/control-plane.test.ts",
    ],
    include: ["packages/**/*.test.ts", "apps/**/*.test.{js,ts}", "tests/**/*.test.{js,ts}"],
    mockReset: true,
    restoreMocks: true,
    testTimeout: 15_000,
  },
});
