/**
 * Formatting utilities — pure functions, no side-effects.
 * Centralised here so all modules use the same locale/timezone conventions.
 */

/**
 * Format a date for display: "2026-03-15", the one format the client agreed
 * for every screen, the same as a date field's value.
 * Returns an empty string when the value is null, undefined or invalid so
 * callers can render it directly without a separate null-check.
 */
export function formatDate(value: Date | string | null | undefined): string {
  return toDateInput(value);
}

/**
 * Format a moment for display: "2026-03-15 09:05", the agreed date format plus a 24-hour time.
 * Uses the supplied IANA time zone when provided (server pages pass the viewer's zone so SSR and
 * client agree), falling back to the runtime's local time. Empty for null, undefined or invalid.
 */
export function formatDateTime(
  value: Date | string | null | undefined,
  timeZone?: string | null,
): string {
  if (value == null) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return "";
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(d);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      const y = get("year");
      const m = get("month");
      const day = get("day");
      const h = get("hour") === "24" ? "00" : get("hour");
      const min = get("minute");
      if (y && m && day && h && min) return `${y}-${m}-${day} ${h}:${min}`;
    } catch {
      // Unknown time zone — fall back to local time below.
    }
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

/**
 * A file size for display, in the units Windows Explorer uses (1 KB = 1024
 * bytes): "820 bytes", "14 KB", "2.4 MB". Empty for null/undefined.
 */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units[unit]}`;
}

/**
 * Convert a Date (or ISO string) to the YYYY-MM-DD string expected by
 * <input type="date">. Returns an empty string for null/undefined so the
 * input renders as empty (not "Invalid Date").
 */
export function toDateInput(value: Date | string | null | undefined): string {
  if (value == null) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return "";
  // Use UTC parts to avoid local-timezone day-shift.
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
