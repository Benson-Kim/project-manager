import { execFile } from "child_process";
import path from "path";
import { promisify } from "util";
import { windowsSystemRoot } from "./app-folders";

const execFileAsync = promisify(execFile);

const USER_SID_RE = /^S-1-5-21(-\d+){4}$/;
const FIRST_ORDINARY_RID = 1000;

/**
 * Same rule as Assert-ApprovableSid in provision.ps1: one local or domain account, never a
 * built-in or well-known group (Everyone, Users, Guests...), which have no S-1-5-21 domain part
 * or a RID below 1000.
 */
export function isApprovableUserSid(sid: string): boolean {
  if (!USER_SID_RE.test(sid)) return false;
  return Number(sid.slice(sid.lastIndexOf("-") + 1)) >= FIRST_ORDINARY_RID;
}

export function parseWhoamiUserSid(output: string): string | undefined {
  const match = /"([^"]*)"\s*$/.exec(output.trim());
  const sid = match?.[1];
  return sid && isApprovableUserSid(sid) ? sid : undefined;
}

/** undefined when it cannot be read or is not an ordinary account: nobody is then approved. */
export async function currentUserSid(): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(
      path.join(windowsSystemRoot(), "System32", "whoami.exe"),
      ["/user", "/fo", "csv", "/nh"],
      { windowsHide: true, timeout: 10_000 },
    );
    return parseWhoamiUserSid(stdout);
  } catch {
    return undefined;
  }
}
