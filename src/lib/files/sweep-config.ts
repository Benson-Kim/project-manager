import { z } from "zod";

const SWEEP_TOKEN_SENTINEL = "replace-with-at-least-32-random-characters";

const sweepConfigSchema = z.object({
  sweepToken: z
    .string()
    .min(32)
    .refine(
      (v) => v !== SWEEP_TOKEN_SENTINEL,
      "FILES_SWEEP_TOKEN must be replaced with a random secret",
    ),
});

export type FileSweepConfig = z.infer<typeof sweepConfigSchema>;

/** Server-only scheduler configuration for /api/internal/files/sweep. */
export function getFileSweepConfig(): FileSweepConfig | null {
  const result = sweepConfigSchema.safeParse({
    sweepToken: process.env.FILES_SWEEP_TOKEN?.trim(),
  });
  return result.success ? result.data : null;
}
