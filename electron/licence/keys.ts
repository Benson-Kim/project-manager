import type { PublicKeys } from "./policy";

declare const __LICENCE_PUBLIC_KEYS__: PublicKeys | undefined;
declare const __LICENCE_SERVICE_URL__: string | undefined;
declare const __LICENCE_BUILD__: LicenceBuild | undefined;

export interface LicenceBuild {
  enforce: boolean;
  beta: boolean;
}

/** Fixed in the bundle, so that a package.json that cannot be read does not end the checking. */
export const LICENCE_BUILD: LicenceBuild = Object.freeze(
  typeof __LICENCE_BUILD__ === "undefined"
    ? { enforce: false, beta: false }
    : { ...__LICENCE_BUILD__ },
);

export const LICENCE_PUBLIC_KEYS: PublicKeys = Object.freeze(
  typeof __LICENCE_PUBLIC_KEYS__ === "undefined" ? {} : { ...__LICENCE_PUBLIC_KEYS__ },
);

export const LICENCE_SERVICE_URL =
  typeof __LICENCE_SERVICE_URL__ === "undefined" ? "" : __LICENCE_SERVICE_URL__;
