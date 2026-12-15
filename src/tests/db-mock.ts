import { vi } from "vitest";

/** Stands in for the database module: `vi.mock("@/lib/db", () => import("@/tests/db-mock"))`. */
export const execProc = vi.fn();
export const execProcSets = vi.fn();
