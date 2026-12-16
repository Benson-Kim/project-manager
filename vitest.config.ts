import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    testTimeout: 15000,
    // electron/ and scripts/desktop/ hold the desktop host and its release helper.
    include: [
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "electron/**/*.test.ts",
      "services/**/*.test.ts",
      "scripts/**/*.test.mjs",
    ],
    environment: "node",
    // The action throttle (ADR-0031) is off in the unit suite; rate-limit.test.ts tests it.
    env: {
      RATE_LIMIT_ACTIONS_PER_MINUTE: "0",
      RATE_LIMIT_EXPORTS_PER_MINUTE: "0",
      RATE_LIMIT_READS_PER_MINUTE: "0",
      RATE_LIMIT_UPLOADS_PER_MINUTE: "0",
      RATE_LIMIT_DOWNLOADS_PER_MINUTE: "0",
      RATE_LIMIT_AUTH_PER_MINUTE: "0",
    },
    coverage: {
      provider: "v8",
      // Scope: all testable TypeScript logic across lib, modules, non-JSX component
      // helpers, app route handlers/helpers, proxy, and Cloudflare licence Worker.
      // Test files and fixtures under **/tests/** are excluded so fixtures never inflate
      // coverage; React TSX views/DOM components are verified in Playwright E2E specs.
      include: [
        "src/lib/**/*.ts",
        "src/modules/**/*.ts",
        "src/components/**/*.ts",
        "src/app/**/*.ts",
        "src/proxy.ts",
        "services/licence/src/**/*.ts",
      ],
      exclude: ["**/tests/**", "**/*.test.ts", "**/*.test.tsx", "src/**/*.tsx", "src/**/*.d.ts"],
      thresholds: {
        lines: 80,
        functions: 80,
      },
    },
  },
});
