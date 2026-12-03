import { randomBytes } from "crypto";
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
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
}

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
