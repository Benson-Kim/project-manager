import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const SHIPPED_PACKAGES = [
  "electron",
  "electron-updater",
  "electron-builder",
  "builder-util-runtime",
  "esbuild",
];

const BLOCKING = new Set(["high", "critical"]);

export function shippedAdvisories(report, shipped = SHIPPED_PACKAGES) {
  const vulnerabilities = report?.vulnerabilities ?? {};
  return Object.entries(vulnerabilities)
    .filter(([name, entry]) => shipped.includes(name) && BLOCKING.has(entry?.severity))
    .map(([name, entry]) => `${name}: ${entry.severity}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const found = shippedAdvisories(JSON.parse(readFileSync(0, "utf8")));
  if (found.length > 0) {
    console.error(`High advisories in packages that ship in the desktop installer:\n${found.join("\n")}`);
    process.exit(1);
  }
  console.log("No high advisories in the packages that ship in the desktop installer.");
}
