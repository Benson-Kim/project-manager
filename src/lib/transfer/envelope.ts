import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "./canonical";
import { TransferRefusal } from "./refusal";

export const ENVELOPE_VERSION = 1;
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_ROWS = 50_000;

export const envelopeSchema = z.strictObject({
  modulus: z.literal(ENVELOPE_VERSION),
  module: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  schemaVersion: z.number().int().min(1).max(10_000),
  app: z.strictObject({
    name: z.string().min(1).max(80),
    version: z.string().min(1).max(40),
  }),
  exportedAtUtc: z.iso.datetime(),
  source: z.strictObject({ projectName: z.string().max(200) }),
  payload: z.record(z.string(), z.unknown()),
  checksum: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});

export type Envelope = z.infer<typeof envelopeSchema>;
export type EnvelopeParts = Omit<Envelope, "checksum">;

const versionPeek = z.looseObject({ modulus: z.number().int().min(1) });

function checksumOf(parts: EnvelopeParts): string {
  return `sha256:${createHash("sha256").update(canonicalJson(parts)).digest("hex")}`;
}

export function sealEnvelope(parts: EnvelopeParts): Envelope {
  return { ...parts, checksum: checksumOf(parts) };
}

export function serializeEnvelope(envelope: Envelope): string {
  return JSON.stringify(envelope);
}

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    throw new TransferRefusal("notModulusFile");
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new TransferRefusal("notModulusFile");
  }
}

/**
 * Reads the outer file and nothing inside it: size first, then JSON, then the version gate (a newer
 * file is refused by name before its unfamiliar members could be called wrong), then the exact
 * envelope shape, then the checksum. A matching checksum only says the file arrived as it was
 * written; it vouches for nothing, and the payload is still checked member by member afterwards.
 */
export function parseEnvelope(bytes: Uint8Array, expectedModule: string): Envelope {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new TransferRefusal("tooLarge", MAX_FILE_BYTES / (1024 * 1024));
  }
  const json = parseJson(decode(bytes));

  const peek = versionPeek.safeParse(json);
  if (!peek.success) throw new TransferRefusal("notModulusFile");
  if (peek.data.modulus > ENVELOPE_VERSION) {
    throw new TransferRefusal("newerEnvelope", peek.data.modulus);
  }

  const parsed = envelopeSchema.safeParse(json);
  if (!parsed.success) throw new TransferRefusal("notModulusFile");
  const { checksum, ...parts } = parsed.data;

  let expected: string;
  try {
    expected = checksumOf(parts);
  } catch {
    throw new TransferRefusal("notModulusFile");
  }
  if (checksum !== expected) throw new TransferRefusal("checksumMismatch");
  if (parts.module !== expectedModule) throw new TransferRefusal("wrongModule");
  return parsed.data;
}
