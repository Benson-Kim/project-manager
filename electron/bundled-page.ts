import path from "path";

const SCHEME = "modulus";
const ORIGIN = `${SCHEME}://app/`;

const CONTENT_TYPES = {
  "licence.html": "text/html; charset=utf-8",
  "splash.html": "text/html; charset=utf-8",
  "splash-logo.png": "image/png",
} as const;

type BundledFile = keyof typeof CONTENT_TYPES;
export type BundledPage = Extract<BundledFile, `${string}.html`>;

export interface BundledPageProtocol {
  registerSchemesAsPrivileged(
    schemes: { scheme: string; privileges: { standard: boolean; secure: boolean } }[],
  ): void;
  handle(scheme: string, handler: (request: { url: string }) => Promise<Response>): void;
}

/** Must run before the app is ready. */
export function registerBundledPageScheme(
  protocol: Pick<BundledPageProtocol, "registerSchemesAsPrivileged">,
): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

/**
 * Serves the pages packed inside app.asar. With the grantFileProtocolExtraPrivileges fuse off,
 * file:// cannot read inside an asar, so BrowserWindow.loadFile shows a blank window.
 */
export function serveBundledPages(
  protocol: Pick<BundledPageProtocol, "handle">,
  dir: string,
  readFile: (file: string) => Promise<Uint8Array<ArrayBuffer>>,
): void {
  protocol.handle(SCHEME, async ({ url }) => {
    const name = new URL(url).pathname.slice(1);
    if (!url.startsWith(ORIGIN) || !Object.hasOwn(CONTENT_TYPES, name)) {
      return new Response(null, { status: 404 });
    }
    return new Response(await readFile(path.join(dir, name)), {
      headers: { "content-type": CONTENT_TYPES[name as BundledFile] },
    });
  });
}

export function bundledPageUrl(page: BundledPage, query: Record<string, string> = {}): string {
  const url = new URL(page, ORIGIN);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.href;
}
