import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  globalIgnores([
    "node_modules/**",
    ".next/**",
    "out/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
    "build/**",
    "dist-installer/**",
    "installers/**",
    // Session scratch (git-excluded): never part of lint, locally or in CI.
    ".agent-scratch/**",
  ]),
  ...nextCoreWebVitals,
  ...nextTypescript,
  prettier,
  {
    // Stored-procedure-only data access: forbid raw SQL execution APIs.
    // (Backstop unit tests: src/tests/no-inline-sql.test.ts, db-gateway.test.ts)
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='query']",
          message:
            "Raw .query() is forbidden — all data access goes through stored procedures (execProc in src/lib/db.ts).",
        },
        {
          selector: "CallExpression[callee.property.name='batch']",
          message:
            "Raw .batch() is forbidden — all data access goes through stored procedures (execProc in src/lib/db.ts).",
        },
      ],
      // STANDARDS §1.4: one ConfirmDialog pattern, no browser prompts.
      "no-alert": "error",
      // STANDARDS §2: src/lib/db.ts is the single database gateway.
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "mssql",
              message:
                "Import mssql only in src/lib/db.ts — repositories use execProc (docs/STANDARDS.md §2).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/lib/db.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/electron/*", "**/electron/**"],
              message:
                "src/ must not import from electron/ — share runtime-neutral contracts in src/lib/.",
            },
            {
              group: ["@/modules/*", "@/modules/**"],
              message: "src/lib/ must not import from @/modules/.",
            },
          ],
        },
      ],
    },
  },
  {
    // Enforce unidirectional layering: src/ never imports electron/, src/lib/ (outside explicit
    // auth bridges) never imports domain modules, and src/components/{shell,ui}/ never imports
    // domain modules (outside explicit documented shell/data-view bridges).
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/**/*.test.ts", "src/**/*.test.tsx", "src/lib/db.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "mssql",
              message:
                "Import mssql only in src/lib/db.ts — repositories use execProc (docs/STANDARDS.md §2).",
            },
          ],
          patterns: [
            {
              group: ["**/electron/*", "**/electron/**"],
              message:
                "src/ must not import from electron/ — share runtime-neutral contracts in src/lib/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/lib/**/*.ts", "src/lib/**/*.tsx"],
    ignores: [
      "src/lib/**/*.test.ts",
      "src/lib/**/*.test.tsx",
      "src/lib/auth/config.ts",
      "src/lib/auth/session-stamp.ts",
      "src/lib/db.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "mssql",
              message:
                "Import mssql only in src/lib/db.ts — repositories use execProc (docs/STANDARDS.md §2).",
            },
          ],
          patterns: [
            {
              group: ["**/electron/*", "**/electron/**"],
              message:
                "src/ must not import from electron/ — share runtime-neutral contracts in src/lib/.",
            },
            {
              group: ["@/modules/*", "@/modules/**"],
              message:
                "src/lib/ must not import from @/modules/ — keep shared utilities domain-neutral.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "src/components/shell/**/*.ts",
      "src/components/shell/**/*.tsx",
      "src/components/ui/**/*.ts",
      "src/components/ui/**/*.tsx",
    ],
    ignores: [
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "src/components/shell/app-shell.tsx",
      "src/components/shell/header-actions.tsx",
      "src/components/shell/sign-out-form.tsx",
      "src/components/ui/attachments/attachments.tsx",
      "src/components/ui/data-view/data-view.tsx",
      "src/components/ui/rich-text/mention-overview.tsx",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "mssql",
              message:
                "Import mssql only in src/lib/db.ts — repositories use execProc (docs/STANDARDS.md §2).",
            },
          ],
          patterns: [
            {
              group: ["**/electron/*", "**/electron/**"],
              message:
                "src/ must not import from electron/ — share runtime-neutral contracts in src/lib/.",
            },
            {
              group: ["@/modules/*", "@/modules/**"],
              message:
                "src/components/{shell,ui}/ must not import domain modules — keep shared UI primitives domain-neutral.",
            },
          ],
        },
      ],
    },
  },
  {
    // Desktop host (Electron main process) is database *administration*
    // tooling — schema apply (DDL), BACKUP/RESTORE, admin bootstrap — not app
    // data access, so the stored-procedure-only rules do not apply to it.
    files: ["electron/**/*.ts", "scripts/desktop/**"],
    rules: {
      "no-restricted-imports": "off",
      "no-restricted-syntax": "off",
    },
  },
  {
    // The licence Worker keeps its own Cloudflare D1 store, and db/tests read
    // tables to check what a proc left there; neither is app data access.
    files: ["services/licence/**/*.ts", "db/tests/**"],
    rules: {
      "no-restricted-syntax": "off",
    },
  },
  {
    // electron-builder loads its config as CommonJS.
    files: ["**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
]);

export default eslintConfig;
