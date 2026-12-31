import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const SKIPPED_DIRS = new Set(["node_modules", ".next", "tests", "__tests__"]);
const CODE = /\.(ts|tsx|mjs|cjs|js)$/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

function sources(dir: string): string[] {
  const full = join(ROOT, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) {
      return SKIPPED_DIRS.has(name) ? [] : sources(path);
    }
    return CODE.test(name) && !TEST_FILE.test(name) ? [path] : [];
  });
}

const APP = [...sources("src"), ...sources("electron")];
const TOOLING = sources("scripts/desktop");

const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

const filesMatching = (files: string[], pattern: RegExp) =>
  files.filter((path) => pattern.test(withoutComments(read(path)))).sort();

function callArguments(text: string, callee: RegExp): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(new RegExp(callee.source + "\\(", "g"))) {
    let depth = 1;
    let at = match.index! + match[0].length;
    const start = at;
    while (at < text.length && depth > 0) {
      if (text[at] === "(") depth += 1;
      else if (text[at] === ")") depth -= 1;
      at += 1;
    }
    found.push(
      text
        .slice(start, at - 1)
        .replace(/\s+/g, " ")
        .replace(/,\s*$/, "")
        .trim(),
    );
  }
  return found;
}

describe("markup injection sinks", () => {
  it("dangerouslySetInnerHTML is used only by the sanctioned renderers", () => {
    expect(filesMatching(APP, /dangerouslySetInnerHTML/)).toEqual([
      "src/components/theme/theme-script.tsx",
      "src/components/ui/rich-text/rich-text-view.tsx",
    ]);
  });

  it("the rich-text renderer only emits what the sanitiser returned", () => {
    const view = withoutComments(read("src/components/ui/rich-text/rich-text-view.tsx"));
    expect(view).toMatch(/const clean = html \? sanitizeRichText\(/);
    expect(view).toMatch(/dangerouslySetInnerHTML=\{\{ __html: clean \}\}/);
  });

  it("the pre-paint script is a constant carrying the request nonce", () => {
    const script = withoutComments(read("src/components/theme/theme-script.tsx"));
    expect(script).toMatch(
      /<script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: prePaintScript \}\}/,
    );
    expect(script).toMatch(
      /export const prePaintScript = themeInitScript \+ sidebarInitScript \+ projectPanelInitScript;/,
    );
  });

  it("nothing writes markup through innerHTML, outerHTML, insertAdjacentHTML or document.write", () => {
    expect(
      filesMatching(
        APP,
        /\.(innerHTML|outerHTML)\s*[+]?=(?!=)|insertAdjacentHTML\s*\(|document\.write(ln)?\s*\(/,
      ),
    ).toEqual([]);
  });
});

describe("dynamic code", () => {
  it("nothing in the app or the desktop shell uses eval or the Function constructor", () => {
    expect(
      filesMatching(
        [...APP, ...TOOLING],
        /(^|[^.\w])eval\s*\(|new\s+Function\s*\(|\bFunction\s*\(\s*["'`]/,
      ),
    ).toEqual([]);
  });

  it("the desktop shell runs script in a page only with JSON-encoded or fixed text", () => {
    const calls = APP.filter((path) => path.startsWith("electron/")).flatMap((path) =>
      callArguments(withoutComments(read(path)), /executeJavaScript/).map((arg) => ({ path, arg })),
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const { path, arg } of calls) {
      const template = arg.startsWith("`");
      const interpolations = [...arg.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]!.trim());
      const quoted = /^["'][^$]*["']$/.test(arg);
      const safe =
        quoted ||
        (template &&
          interpolations.every(
            (part) => part.startsWith("JSON.stringify(") || part.endsWith(".toString()"),
          ));
      expect(safe, `${path}: ${arg}`).toBe(true);
    }
  });
});

describe("process execution", () => {
  const SHELL_CALL = /(^|[^.\w])(exec|execSync)\s*\(/;

  it("the app and the desktop shell start programs with an argument list, never a shell string", () => {
    expect(filesMatching(APP, SHELL_CALL)).toEqual([]);
    expect(filesMatching(APP, /\bshell\s*:\s*true/)).toEqual([]);
  });

  it("the build scripts run a shell string only from the one runner, and only on fixed text or validated values", () => {
    const users = filesMatching(TOOLING, /(^|[^.\w])(exec|execSync)\s*\(/);
    expect(users).toEqual(["scripts/desktop/build.mjs"]);
    const build = withoutComments(read("scripts/desktop/build.mjs"));
    expect([...build.matchAll(/execSync\(/g)]).toHaveLength(1);
    expect(build).toMatch(/if \(!\/\^\\d\+\\\.\\d\+\\\.\\d\+\$\/\.test\(version\)\) throw/);
  });

  it("no child process call builds its command from a template literal over request or cookie data", () => {
    const offenders = filesMatching(
      APP,
      /(execFile|execFileSync|spawn|spawnSync|fork)\(\s*`[^`]*\$\{[^}]*(request|req\.|cookie|params|searchParams|formData)/,
    );
    expect(offenders).toEqual([]);
  });
});

describe("desktop shell trust boundary", () => {
  const main = withoutComments(read("electron/main.ts"));

  it("shell.openExternal is called in one place, which allows only http, https and mailto", () => {
    expect(filesMatching(APP, /shell\.openExternal\s*\(/)).toEqual(["electron/main.ts"]);
    expect([...main.matchAll(/shell\.openExternal\s*\(/g)]).toHaveLength(1);
    expect(main).toMatch(
      /if \(\/\^https\?:\\\/\\\/\/i\.test\(target\) \|\| \/\^mailto:\/i\.test\(target\)\)\s*shell\.openExternal\(target\)/,
    );
  });

  it("shell.openPath is called only from the shell file, on fixed folders or the checked local-path handler", () => {
    expect(filesMatching(APP, /shell\.(openPath|showItemInFolder)\s*\(/)).toEqual([
      "electron/main.ts",
    ]);
    expect(callArguments(main, /shell\.(?:openPath|showItemInFolder)/).sort()).toEqual(
      [
        "cfg.backupDir",
        "dir",
        "namedFile",
        "path.dirname(log.file)",
        "path.dirname(log.file)",
        "target",
      ].sort(),
    );
    const files = callArguments(main, /(?:await|void) messageAbout/).map(
      (args) => args.split(",")[0],
    );
    expect(new Set(files)).toEqual(
      new Set(["undefined", "log.file", "r.copy ?? r.file", "safetyBackup"]),
    );
  });

  it("the local-path handler re-checks the path and the sender before opening anything", () => {
    const handler = withoutComments(read("electron/local-path.ts"));
    expect(handler).toMatch(/localPathProblem\(/);
    expect(handler).toMatch(/mainFrameFromApp\(event,/);
    expect(handler).toMatch(/kindOf\(/);
    const gate = withoutComments(read("electron/sender-gate.ts"));
    expect(gate).toMatch(/frame === event\.sender\.mainFrame/);
    expect(gate).toMatch(/new URL\(frame\.url\)\.origin === new URL\(serverUrl\)\.origin/);
  });

  it("every window the shell creates is sandboxed, isolated, without node integration", () => {
    for (const path of ["electron/main.ts", "electron/print-preview.ts"]) {
      const text = withoutComments(read(path));
      const windows = [...text.matchAll(/webPreferences:\s*\{[^}]*\}/g)].map((m) => m[0]);
      expect(windows.length, path).toBeGreaterThan(0);
      for (const prefs of windows) {
        expect(prefs, path).toMatch(/sandbox:\s*true/);
        expect(prefs, path).toMatch(/contextIsolation:\s*true/);
        expect(prefs, path).toMatch(/nodeIntegration:\s*false/);
      }
    }
    expect(
      filesMatching(
        APP,
        /webSecurity\s*:\s*false|allowRunningInsecureContent\s*:\s*true|nodeIntegration\s*:\s*true|contextIsolation\s*:\s*false|sandbox\s*:\s*false|enableRemoteModule/,
      ),
    ).toEqual([]);
  });

  it("external navigation and new windows are intercepted for every app window", () => {
    expect(main).toMatch(/setWindowOpenHandler\(/);
    expect(main).toMatch(/contents\.on\("will-navigate"/);
    expect(main).toMatch(
      /new URL\(target\)\.origin === new URL\(server\?\.url \?\? origin\)\.origin/,
    );
  });
});

describe("the viewer's time-zone cookie", () => {
  it("is named in the shared constant, written by the shell and read by the server in one file each", () => {
    expect(filesMatching(APP, /VIEWER_TIME_ZONE_COOKIE/)).toEqual([
      "src/components/shell/viewer-time-zone.tsx",
      "src/lib/local-time.ts",
      "src/lib/viewer-day.ts",
    ]);
    expect(filesMatching(APP, /["'`]viewer-tz["'`]/)).toEqual(["src/lib/local-time.ts"]);
  });

  it("only viewer-day.ts reads it on the server, through the parser", () => {
    expect(
      filesMatching(
        APP,
        /cookies\(\)[\s\S]{0,200}VIEWER_TIME_ZONE_COOKIE|\.get\(VIEWER_TIME_ZONE_COOKIE\)/,
      ),
    ).toEqual(["src/lib/viewer-day.ts"]);
    const day = withoutComments(read("src/lib/viewer-day.ts"));
    expect(day).toMatch(/parseViewerTimeZone\(store\.get\(VIEWER_TIME_ZONE_COOKIE\)\?\.value\)/);
    expect(day).toMatch(/ZONE_SHAPE = \/\^\[A-Za-z\]\[A-Za-z0-9_\+\\-\/\]\{0,63\}\$\//);
    expect(day).toMatch(/isValidTimeZone\(value\)/);
  });

  it("decodeURIComponent runs only inside the guarded cookie parser", () => {
    expect(filesMatching(APP, /decodeURIComponent\s*\(/)).toEqual(["src/lib/viewer-day.ts"]);
    const day = withoutComments(read("src/lib/viewer-day.ts"));
    expect(day).toMatch(
      /try \{\s*value = decodeURIComponent\(raw\);\s*\} catch \{\s*return null;\s*\}/,
    );
  });

  it("the shell writes it without any session data and never to an HTTP-only or secure session cookie name", () => {
    const writer = withoutComments(read("src/components/shell/viewer-time-zone.tsx"));
    expect(writer).toMatch(
      /document\.cookie = `\$\{VIEWER_TIME_ZONE_COOKIE\}=\$\{encoded\}; path=\/; max-age=\$\{YEAR\}; samesite=lax\$\{secure\}`/,
    );
    expect(writer).toMatch(/location\.protocol === "https:" \? "; secure" : ""/);
    expect(writer).not.toMatch(/authjs|session|token/i);
  });
});

describe("session cookie and sign-in gate", () => {
  it("nothing in the app overrides the Auth.js cookie attributes", () => {
    const config = withoutComments(read("src/lib/auth/config.ts"));
    expect(config).not.toMatch(/cookies\s*:\s*\{/);
    expect(config).not.toMatch(/useSecureCookies\s*:\s*false/);
    expect(config).toMatch(/strategy:\s*"jwt"/);
  });

  it("only the proxy and the auth config name the session cookie", () => {
    expect(
      filesMatching(APP, /authjs\.session-token|__Secure-authjs|next-auth\.session-token/),
    ).toEqual(["src/proxy.ts"]);
  });

  it("the proxy leaves out of its gate only the file and internal routes, and every API route checks for itself", () => {
    const proxy = withoutComments(read("src/proxy.ts"));
    expect(proxy).toMatch(/api\/files\(\?:\/\|\$\)\|api\/internal\(\?:\/\|\$\)/);
    const routes = APP.filter((p) => /^src\/app\/api\/.+\/route\.ts$/.test(p));
    const unguarded = routes.filter((p) => {
      if (/^src\/app\/api\/(auth|internal)\//.test(p) || p === "src/app/api/health/route.ts") {
        return false;
      }
      const source = withoutComments(read(p));
      // The calendar feed has no session by design: its secret link is its only key.
      if (p === "src/app/api/calendar-feed/[token]/route.ts") {
        return !/resolveCalendarFeedToken\(token\)/.test(source);
      }
      return !/auth\.getSession\(\)|requireSession|getSession\(|\bfileRoute\b/.test(source);
    });
    expect(unguarded).toEqual([]);
  });

  it("keeps the unauthenticated health probe strictly read-only with no user or error leakage", () => {
    const health = withoutComments(read("src/app/api/health/route.ts"));
    expect(health).toContain('execProc("usp_Role_List")');
    expect(health).not.toContain("@/modules/");
    expect(health).toContain('"no-store"');
  });
});

describe("machine-to-machine route", () => {
  it("the shared dispatch token check compares in constant time", () => {
    const check = withoutComments(read("src/lib/dispatch-auth.ts"));
    expect(check).toMatch(/timingSafeEqual\(supplied, target\)/);
    expect(check).toMatch(/supplied\.length === target\.length/);
  });

  it.each([
    "src/app/api/internal/todo-alerts/dispatch/route.ts",
    "src/app/api/internal/calendar-sync/run/route.ts",
    "src/app/api/internal/files/sweep/route.ts",
  ])("%s refuses without the shared dispatch token check", (file) => {
    const route = withoutComments(read(file));
    expect(route).toMatch(/from "@\/lib\/dispatch-auth"/);
    expect(route).toMatch(/hasDispatchToken\(request,/);
    expect(route).not.toMatch(/function hasDispatchToken|timingSafeEqual/);
  });

  it("the background calendar sync moves no to-do while the licence is read-only", () => {
    const route = withoutComments(read("src/app/api/internal/calendar-sync/run/route.ts"));
    expect(route.indexOf("await refuseIfReadOnly()")).toBeGreaterThan(-1);
    expect(route.indexOf("await refuseIfReadOnly()")).toBeLessThan(
      route.indexOf("syncAllConnections("),
    );
  });
});

describe("cross-window channels", () => {
  it("only same-origin channels exist: no WebSocket, EventSource or SharedWorker, no wildcard postMessage", () => {
    expect(filesMatching(APP, /new\s+(WebSocket|EventSource|SharedWorker)\s*\(/)).toEqual([]);
    expect(
      filesMatching(
        APP.filter((p) => p.startsWith("src/")),
        /\.postMessage\([^)]*,\s*["']\*["']\)/,
      ),
    ).toEqual([]);
    expect(
      filesMatching(
        APP.filter((p) => p.startsWith("src/")),
        /window\.addEventListener\(\s*["']message["']/,
      ),
    ).toEqual([]);
  });

  it("a message on the pending-link channel is validated before it is stored or shown", () => {
    const storage = withoutComments(
      read("src/modules/cross-links/components/pending-link-storage.ts"),
    );
    expect(storage).toMatch(/pendingSourceSchema\.safeParse\(msg\.payload\)/);
    expect(storage).toMatch(/if \(!parsed\.success\) return;/);
  });

  it("the save channel carries only validated minimal scope metadata and rejects arbitrary data", () => {
    const channel = withoutComments(read("src/lib/cross-window.ts"));
    expect(channel).toMatch(/saveMessageSchema\.safeParse\(/);
    expect(channel).toMatch(/\.strict\(\)/);
    expect(channel).toMatch(/if \(!parsed\.success\) return;/);
  });
});

describe("CI workflows", () => {
  const workflows = readdirSync(join(ROOT, ".github/workflows")).filter((n) => /\.ya?ml$/.test(n));

  it.each(workflows)("%s never runs on pull_request_target or workflow_run", (name) => {
    expect(read(`.github/workflows/${name}`)).not.toMatch(
      /^\s*(pull_request_target|workflow_run)\s*:/m,
    );
  });

  it.each(workflows)("%s puts no event text into a shell body", (name) => {
    const text = read(`.github/workflows/${name}`);
    const runBodies = [
      ...text.matchAll(
        /^(\s*)(?:-\s+)?run:\s*(\|[-+]?|>[-+]?)?[^\n]*\n((?:\1\s+[^\n]*\n|\s*\n)*)/gm,
      ),
    ].map((m) => m[0]);
    for (const body of runBodies) {
      expect(body).not.toMatch(
        /\$\{\{\s*(github\.event\.|github\.head_ref|github\.ref_name|inputs\.|steps\.[\w-]+\.outputs\.)/,
      );
    }
  });

  it.each(workflows)("%s declares token permissions", (name) => {
    expect(read(`.github/workflows/${name}`)).toMatch(/^\s*permissions:/m);
  });
});

describe("shipped configuration examples", () => {
  const exampleValue = (key: string) =>
    new RegExp(`^${key}=(.*)$`, "m").exec(read(".env.example"))?.[1]?.trim() ?? "";

  it("the example session secret is one the sign-in secret check refuses", () => {
    const minimum = /secret\.length < (\d+)/.exec(read("src/lib/auth/config.ts"))?.[1];
    expect(Number(minimum)).toBeGreaterThanOrEqual(32);
    expect(exampleValue("AUTH_SECRET").length).toBeLessThan(Number(minimum));
  });

  it("the push dispatch and orphan sweep token placeholders are empty, so both stay off until generated", () => {
    expect(exampleValue("ALERT_PUSH_DISPATCH_TOKEN")).toBe("");
    expect(exampleValue("FILES_SWEEP_TOKEN")).toBe("");
  });

  it("the calendar sync key, client secrets and run token are listed empty, so calendar sync stays off until set", () => {
    for (const key of [
      "CALENDAR_TOKEN_KEY",
      "CALENDAR_GOOGLE_CLIENT_SECRET",
      "CALENDAR_MICROSOFT_CLIENT_SECRET",
      "CALENDAR_SYNC_DISPATCH_TOKEN",
    ]) {
      expect(read(".env.example"), key).toMatch(new RegExp(`^${key}=$`, "m"));
    }
  });

  it("local scratch notes cannot be committed from a fresh clone", () => {
    expect(read(".gitignore").split(/\r?\n/)).toContain(".agent-scratch/");
  });
});

describe("supply chain and local services", () => {
  it("the development database is published on the loopback address only", () => {
    const published = [
      ...read("docker-compose.yml").matchAll(/^\s*-\s*["']?([\d.:]*1433:1433)["']?\s*$/gm),
    ];
    expect(published.length).toBeGreaterThan(0);
    for (const [, mapping] of published) expect(mapping).toMatch(/^127\.0\.0\.1:/);
  });

  it("the security workflow also runs on pull requests", () => {
    expect(read(".github/workflows/security.yml")).toMatch(/^on:[\s\S]*?^ {2}pull_request:/m);
  });

  it("the security workflow audits the packages that ship in the desktop installer", () => {
    expect(read(".github/workflows/security.yml")).toMatch(
      /npm audit --json \| node scripts\/audit-desktop-shipped\.mjs/,
    );
  });

  it("container images are pinned to a digest by dependency updates", () => {
    const rules = JSON.parse(read("renovate.json")).packageRules as {
      matchDatasources?: string[];
      pinDigests?: boolean;
    }[];
    expect(
      rules.some((rule) => rule.matchDatasources?.includes("docker") && rule.pinDigests === true),
    ).toBe(true);
  });
});
