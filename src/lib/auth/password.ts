import argon2 from "argon2";
import { AppError } from "../errors";

/**
 * Password hashing (STANDARDS §4): argon2id m=19456 KiB, t=2, p=1 (OWASP
 * baseline). Server-only — argon2 is a native module; the shared zod policy
 * lives in ./password-policy so client bundles never import this file.
 */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hard upper bound on UTF-8 byte length before passing inputs into native argon2id. */
export const MAX_PASSWORD_BYTES = 1024;

/** Keep at least one libuv thread free for fs/dns while bounding memory (~19 MiB/op). */
const RAW_UV_THREADS = process.env.UV_THREADPOOL_SIZE?.trim() ?? "";
const UV_THREADS =
  /^\d+$/.test(RAW_UV_THREADS) && Number.isSafeInteger(Number(RAW_UV_THREADS))
    ? Math.max(1, Number(RAW_UV_THREADS))
    : 4;
export const MAX_ARGON2_CONCURRENCY = Math.max(1, Math.min(3, UV_THREADS - 1));
export const MAX_ARGON2_QUEUE = 32;

export interface ConcurrencySemaphore {
  run<T>(task: () => Promise<T>): Promise<T>;
  readonly active: number;
  readonly queued: number;
}

export function createConcurrencySemaphore(
  maxActive: number,
  maxQueue: number,
): ConcurrencySemaphore {
  let active = 0;
  const waiters: Array<() => void> = [];

  return {
    get active() {
      return active;
    },
    get queued() {
      return waiters.length;
    },
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active >= maxActive) {
        if (waiters.length >= maxQueue) {
          throw new AppError("RATE_LIMITED", "Too many authentication requests");
        }
        await new Promise<void>((resolve) => waiters.push(resolve));
      } else {
        active += 1;
      }
      try {
        return await task();
      } finally {
        const next = waiters.shift();
        if (next) {
          next();
        } else {
          active -= 1;
        }
      }
    },
  };
}

const argon2Semaphore = createConcurrencySemaphore(MAX_ARGON2_CONCURRENCY, MAX_ARGON2_QUEUE);

function withinByteLimit(password: string): boolean {
  return typeof password === "string" && Buffer.byteLength(password, "utf8") <= MAX_PASSWORD_BYTES;
}

export async function hashPassword(password: string): Promise<string> {
  if (!withinByteLimit(password)) {
    throw new AppError("VALIDATION", "Password exceeds maximum allowed length");
  }
  return argon2Semaphore.run(() => argon2.hash(password, ARGON2_OPTIONS));
}

/** Constant-time verify; returns false on oversized inputs or malformed hashes instead of throwing. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (!withinByteLimit(password)) return false;
  return argon2Semaphore.run(async () => {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  });
}
