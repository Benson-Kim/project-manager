/**
 * Shared safe logging helpers (CWE-117 log injection, CWE-532 secret/PII
 * leakage, and CWE-400 log-flood prevention).
 */

const ANSI_CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const ANSI_OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const LINE_CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

const ESCAPES: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/**
 * Normalize a log field onto a single printable line, escaping/stripping
 * newlines, Unicode line separators, ANSI CSI/OSC sequences, and control bytes.
 */
export function singleLine(input: unknown, maxLength = 500): string {
  const raw = typeof input === "string" ? input : String(input ?? "");
  const stripped = raw
    .replace(ANSI_OSC, " ")
    .replace(ANSI_CSI, " ")
    .replace(
      LINE_CONTROL,
      (ch) => ESCAPES[ch] ?? `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
    )
    .trim();
  if (stripped.length <= maxLength) return stripped;
  return `${stripped.slice(0, Math.max(0, maxLength - 3))}...`;
}

/** Mask Bearer/Basic auth headers, URL credentials, JWTs, API keys, DB secrets, and OAuth tokens and codes. */
export function redactSecrets(input: string): string {
  return input
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, "$1 [REDACTED]")
    .replace(/\b([a-z][a-z0-9+.-]{1,15}:\/\/)([^:\s/@]+):([^\s/]+)@/gi, "$1[REDACTED]:[REDACTED]@")
    .replace(
      /\b(password|pwd|secret|token|apikey|api_key|auth_secret|privatekey|vapid_private_key|sa_password|db_password|refresh_token|access_token|id_token|client_secret|code_verifier)(["']?)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^;\s,&]+)/gi,
      "$1$2$3[REDACTED]",
    )
    .replace(/(^|[?&])code=[^&#\s"']+/gi, "$1code=[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g, "[REDACTED_JWT]")
    .replace(
      /\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|re_[A-Za-z0-9_]{12,})\b/g,
      "[REDACTED_KEY]",
    );
}

/**
 * Redact secrets and strip ANSI CSI/OSC sequences and C0/C1 control characters
 * from a stack trace while preserving `\n` line breaks.
 */
export function sanitizeStack(stack: string): string {
  return redactSecrets(stack)
    .replace(ANSI_OSC, "")
    .replace(ANSI_CSI, "")
    .replace(LINE_CONTROL, (ch) => (ch === "\n" ? "\n" : ""));
}

/** Strip credentials, query strings, and fragments before logging a URL. */
export function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return singleLine(`${parsed.origin}${parsed.pathname}`, 300);
  } catch {
    const withoutQuery = rawUrl.split(/[?#]/, 1)[0] ?? "";
    return singleLine(redactSecrets(withoutQuery), 300);
  }
}

export interface SafeErrorMeta {
  name: string;
  code?: string;
  message: string;
}

/** Extract bounded, redacted, single-line error metadata without stack or secret exposure. */
export function safeErrorMeta(err: unknown): SafeErrorMeta {
  if (err instanceof Error) {
    const codeRaw = (err as { code?: unknown }).code;
    const code =
      typeof codeRaw === "string" || typeof codeRaw === "number"
        ? singleLine(String(codeRaw), 64)
        : undefined;
    return {
      name: singleLine(err.name || "Error", 64),
      ...(code ? { code } : {}),
      message: singleLine(redactSecrets(err.message || err.name || "unknown"), 300),
    };
  }
  if (err && typeof err === "object") {
    const rec = err as { code?: unknown; statusCode?: unknown; message?: unknown };
    const codeRaw = rec.code ?? rec.statusCode;
    const code =
      typeof codeRaw === "string" || typeof codeRaw === "number"
        ? singleLine(String(codeRaw), 64)
        : undefined;
    const msg = typeof rec.message === "string" ? rec.message : "unknown";
    return {
      name: "Error",
      ...(code ? { code } : {}),
      message: singleLine(redactSecrets(msg), 300),
    };
  }
  return {
    name: "Error",
    message: singleLine(redactSecrets(String(err)), 300),
  };
}

export interface ThrottledLogger {
  shouldLog(key: string): boolean;
  reset(): void;
}

/** Suppress repeated warning/error emissions for identical keys within `intervalMs`. */
export function createThrottledLogger(opts?: {
  intervalMs?: number;
  maxKeys?: number;
  now?: () => number;
}): ThrottledLogger {
  const intervalMs = opts?.intervalMs ?? 30_000;
  const maxKeys = opts?.maxKeys ?? 500;
  const now = opts?.now ?? Date.now;
  const seen = new Map<string, number>();

  return {
    shouldLog(key: string): boolean {
      const ts = now();
      const prev = seen.get(key);
      if (prev !== undefined && ts - prev < intervalMs) {
        return false;
      }
      seen.delete(key);
      if (seen.size >= maxKeys) {
        const oldest = seen.keys().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      seen.set(key, ts);
      return true;
    },
    reset() {
      seen.clear();
    },
  };
}
