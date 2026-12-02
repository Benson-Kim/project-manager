declare const __SETUP_HASHES__: Record<string, string> | undefined;

/**
 * SHA-256 of each file the elevated setup may run, fixed when this build was made
 * (scripts/desktop/build.mjs). Null only in a development run, where the files are the repo's own.
 */
export const SETUP_HASHES: Readonly<Record<string, string>> | null =
  typeof __SETUP_HASHES__ === "undefined" ? null : Object.freeze({ ...__SETUP_HASHES__ });
