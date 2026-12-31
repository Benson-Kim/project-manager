import { randomBytes } from "crypto";
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import os from "os";
import { MARK_KEY_BYTES, type Mark, type SignedDocument, type Usage } from "./policy";

export interface Sealer {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(sealed: Buffer): string;
}

export interface LicenceState {
  licence: SignedDocument | null;
  checkIn: SignedDocument | null;
  mark: Mark | null;
  usage: Usage | null;
  stateMac?: string | null;
  markKey: string;
  machine?: KeptMachine;
  /** The second copy of the mark of earlier use, with the PC it was read on. */
  keptUse?: KeptMachine;
}

/**
 * The id of the PC a licence was last saved on, with that PC's name: the sealed file can follow a
 * roaming Windows user to another PC, where the id must not be taken for its own.
 */
export interface KeptMachine {
  hash: string;
  host: string;
}

export const thisHost = (): string => os.hostname().toLowerCase();

export interface StateStore {
  read(): LicenceState;
  write(state: LicenceState): void;
}

const empty = (): LicenceState => ({
  licence: null,
  checkIn: null,
  mark: null,
  usage: null,
  stateMac: null,
  markKey: randomBytes(MARK_KEY_BYTES).toString("base64url"),
});

const MACHINE_HASH = /^[0-9a-f]{64}$/;

function keptMachine<Field extends "machine" | "keptUse">(
  field: Field,
  value: Partial<KeptMachine> | undefined,
): Partial<Record<Field, KeptMachine>> {
  const { hash, host } = value ?? {};
  const valid =
    typeof host === "string" && host && typeof hash === "string" && MACHINE_HASH.test(hash);
  return (valid ? { [field]: { hash, host } } : {}) as Partial<Record<Field, KeptMachine>>;
}

const fullKey = (key: unknown): key is string =>
  typeof key === "string" && Buffer.from(key, "base64url").length >= MARK_KEY_BYTES;

function isSymlink(filePath: string): boolean {
  try {
    return lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

export class SealedStateFile implements StateStore {
  constructor(
    private readonly path: string,
    private readonly sealer: Sealer,
  ) {}

  read(): LicenceState {
    if (!this.sealer.isEncryptionAvailable() || !existsSync(this.path) || isSymlink(this.path)) {
      return empty();
    }
    try {
      const state = JSON.parse(
        this.sealer.decryptString(readFileSync(this.path)),
      ) as Partial<LicenceState>;
      if (!fullKey(state.markKey)) return empty();
      return {
        licence: state.licence ?? null,
        checkIn: state.checkIn ?? null,
        mark: state.mark ?? null,
        usage: state.usage ?? null,
        stateMac: state.stateMac ?? null,
        markKey: state.markKey,
        ...keptMachine("machine", state.machine),
        ...keptMachine("keptUse", state.keptUse),
      };
    } catch {
      return empty();
    }
  }

  write(state: LicenceState): void {
    if (!this.sealer.isEncryptionAvailable()) return;
    if (existsSync(this.path) && isSymlink(this.path)) {
      throw new Error(`Refusing to write licence state through symbolic link: ${this.path}`);
    }
    const temp = `${this.path}.${randomBytes(8).toString("hex")}.tmp`;
    writeFileSync(temp, this.sealer.encryptString(JSON.stringify(state)), { flag: "wx" });
    try {
      renameSync(temp, this.path);
    } catch (err) {
      rmSync(temp, { force: true });
      throw err;
    }
  }
}
