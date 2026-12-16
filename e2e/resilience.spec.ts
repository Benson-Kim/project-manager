import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { DEFAULT_IDLE_TIMEOUT_MINUTES } from "@/lib/auth/idle-timeout";
import { messages } from "@/lib/messages";
import { expectListed, openListed } from "./support/datasheet";

/**
 * Resilience, health probe, SW offline fallback, landmark hygiene, 409 soft recovery,
 * 360px mobile navigation, and session expiry / revocation guardrails.
 */

const U = messages.settings.users;
const E2E_PASSWORD = process.env.E2E_USER_PASSWORD ?? "";

test("/api/health returns 200 ok with Cache-Control: no-store and due-alerts sends unauthenticated callers to sign-in", async ({
  request,
  playwright,
}) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  await expect(res.json()).resolves.toEqual({ ok: true });

  const anon = await playwright.request.newContext({
    baseURL: res.url().replace(/\/api\/health$/, ""),
    storageState: { cookies: [], origins: [] },
  });
  try {
    const due = await anon.get("/api/due-alerts", { maxRedirects: 0 });
    expect(due.status()).toBe(307);
    expect(due.headers().location).toMatch(/\/login$/);
  } finally {
    await anon.dispose();
  }
});

test("app routes expose exactly one <main> landmark and pass Axe landmark best practices", async ({
  page,
}) => {
  for (const route of ["/", "/projects/2", "/projects/2/notes", "/todo"]) {
    await page.goto(route);
    await expect(page.locator("main")).toHaveCount(1);
    const axe = await new AxeBuilder({ page })
      .withRules(["landmark-no-duplicate-main", "landmark-main-is-top-level"])
      .analyze();
    expect(axe.violations, `landmark violations on ${route}`).toEqual([]);
  }
});

test("Service Worker serves real offline fallback under context.setOffline(true) and recovers online", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("main")).toBeVisible();

  const hasController = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return false;
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), {
          once: true,
        });
        setTimeout(resolve, 4000);
      });
    }
    return Boolean(navigator.serviceWorker.controller);
  });
  if (!hasController) {
    await page.reload();
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) await navigator.serviceWorker.ready;
    });
  }

  await context.setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: messages.app.offline })).toBeVisible();

  const offlineRes = await page.goto("/projects/2");
  expect(offlineRes?.status()).toBe(503);
  await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();

  await context.setOffline(false);
  await page.goto("/projects/2");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByText(messages.app.offline)).toHaveCount(0);
});

test("optimistic-concurrency 409 discard refreshes keyword state in datasheet mode without full document reload", async ({
  browser,
}) => {
  const ctxA = await browser.newContext({ storageState: "e2e/.auth/pm.json" });
  const ctxB = await browser.newContext({ storageState: "e2e/.auth/pm.json" });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  try {
    const marker = `e2e-409-${Date.now()}`;
    await pageA.goto("/projects/2/keywords?id=new");
    const formA = pageA.getByTestId("keyword-form");
    await formA.getByLabel(messages.keywords.keyword).fill(marker);
    await formA.getByTestId("keyword-save").click();
    await expect(formA).toHaveCount(0);

    await pageA.goto(`/projects/2/keywords?view=list&q=${encodeURIComponent(marker)}`);
    await expectListed(pageA, marker);
    await openListed(pageA, marker);
    await expect(formA).toBeVisible();
    const sheetUrl = pageA.url();

    await pageB.goto(sheetUrl);
    const formB = pageB.getByTestId("keyword-form");
    await expect(formB).toBeVisible();

    // Tab B saves first, advancing RowVer.
    await formB.getByLabel(messages.keywords.definition).fill("Updated by B");
    await formB.getByTestId("keyword-save").click();
    await expect(formB).toHaveCount(0);

    // Mark window on Tab A to verify soft router refresh rather than full document reload.
    await pageA.evaluate(() => {
      (window as unknown as { __softCheck?: boolean }).__softCheck = true;
    });

    // Tab A attempts to save with stale RowVer -> receives conflict recovery controls.
    await formA.getByLabel(messages.keywords.definition).fill("Stale update by A");
    await formA.getByTestId("keyword-save").click();
    const resolveBtn = pageA.getByTestId("conflict-resolve");
    await expect(resolveBtn).toBeVisible();

    // The choices open by themselves as soon as the conflict is found.
    await expect(pageA.getByTestId("conflict-dialog")).toBeVisible();
    await pageA.getByTestId("conflict-discard").click();

    await expect(resolveBtn).toHaveCount(0);
    await expect(formA.getByLabel(messages.keywords.definition)).toHaveValue("Updated by B");
    const survived = await pageA.evaluate(
      () => (window as unknown as { __softCheck?: boolean }).__softCheck === true,
    );
    expect(survived).toBe(true);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("360px mobile viewport renders shell without horizontal overflow and opens drawer navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const route of ["/", "/projects/2"]) {
    await page.goto(route);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByTestId("sidebar")).toBeHidden();
    await expect(page.getByTestId("open-drawer")).toBeVisible();
    const fitsViewport = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(fitsViewport, `horizontal overflow on ${route} at 360px`).toBe(true);
  }

  await page.goto("/");
  await page.getByTestId("open-drawer").click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: messages.nav.projects }).click();
  await page.waitForURL("/projects");
  await expect(drawer).toBeHidden();
});

test("useAlertPoller handles 401 unauthorized polling response and navigates to sign-in", async ({
  page,
}) => {
  await page.route("**/api/due-alerts*", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: "[]",
    }),
  );

  await page.goto("/");
  const expiredToast = page
    .getByTestId("toast-warning")
    .filter({ hasText: messages.errors.UNAUTHENTICATED })
    .first();
  await expect(expiredToast).toBeVisible({ timeout: 15_000 });
  await expiredToast.getByRole("button", { name: messages.auth.signIn }).click();
  await page.waitForURL(/\/login\?reason=expired/);
});

test.describe("session expiry, mustChangePassword, and SessionVersion revocation", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("enforces mustChangePassword redirect, idle sign-out, and server SessionVersion revocation", async ({
    browser,
  }) => {
    test.slow();
    if (!E2E_PASSWORD) throw new Error("E2E_USER_PASSWORD must be set for the e2e suite");

    const username = `e2e-res-${Date.now().toString(36)}`;
    const tempPw = `Tmp-${randomUUID()}`;
    const nextPw = `Next-${randomUUID()}`;

    const ctxAdmin = await browser.newContext();
    const ctxUser = await browser.newContext();
    let ctxStale: Awaited<ReturnType<typeof browser.newContext>> | null = null;
    const pageAdmin = await ctxAdmin.newPage();
    const pageUser = await ctxUser.newPage();
    let created = false;

    try {
      // 1. Admin creates a fresh throwaway account (MustChangePassword = 1).
      await pageAdmin.goto("/login");
      await pageAdmin.getByLabel(messages.auth.username).fill("e2e-admin");
      await pageAdmin.getByLabel(messages.auth.password, { exact: true }).fill(E2E_PASSWORD);
      await pageAdmin.getByRole("button", { name: messages.auth.signIn }).click();
      await pageAdmin.waitForURL("/");

      await pageAdmin.goto(`/settings/users?q=${username}`);
      await pageAdmin.getByTestId("add-user").click();
      const addDialog = pageAdmin.getByRole("dialog");
      await addDialog.getByLabel(U.username, { exact: true }).fill(username);
      await addDialog.getByLabel(U.displayName, { exact: true }).fill("E2E Resilience User");
      await addDialog.getByLabel(U.temporaryPassword, { exact: true }).fill(tempPw);
      await addDialog.getByRole("button", { name: U.add }).click();
      const userRow = pageAdmin
        .getByTestId("users-table")
        .getByRole("row")
        .filter({ hasText: username });
      await expect(userRow).toBeVisible();
      created = true;

      // 2. Temporary password sign-in must gate all routes onto /change-password until changed.
      await pageUser.goto("/login");
      await pageUser.getByLabel(messages.auth.username).fill(username);
      await pageUser.getByLabel(messages.auth.password, { exact: true }).fill(tempPw);
      await pageUser.getByRole("button", { name: messages.auth.signIn }).click();
      await expect(
        pageUser.getByRole("heading", { name: messages.auth.changePasswordTitle }),
      ).toBeVisible();

      await pageUser.goto("/");
      await pageUser.waitForURL(/\/change-password/);

      await pageUser.getByLabel(messages.auth.currentPassword).fill(tempPw);
      await pageUser.getByLabel(messages.auth.newPassword, { exact: true }).fill(nextPw);
      await pageUser.getByLabel(messages.auth.confirmPassword).fill(nextPw);
      await pageUser.getByRole("button", { name: messages.auth.changePassword }).click();
      await pageUser.waitForURL("/");
      await expect(pageUser.getByRole("heading", { name: messages.home.title })).toBeVisible();

      // Snapshot a valid session for stale-SessionVersion verification without another /login call.
      const validState = await ctxUser.storageState();
      ctxStale = await browser.newContext({ storageState: validState });
      const pageStale = await ctxStale.newPage();
      await pageStale.goto("/");
      await expect(pageStale.getByRole("heading", { name: messages.home.title })).toBeVisible();

      // 3. Live idle watcher signs out the active session and redirects to /login?reason=expired.
      await expect
        .poll(() => pageUser.evaluate(() => localStorage.getItem("pm:lastActivity")))
        .not.toBeNull();
      await pageUser.clock.setFixedTime(Date.now() + (DEFAULT_IDLE_TIMEOUT_MINUTES + 1) * 60_000);
      await pageUser.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await pageUser.waitForURL(/\/login\?reason=expired/);
      await expect(
        pageUser.getByRole("status").filter({ hasText: messages.auth.sessionExpired }),
      ).toBeVisible();

      // 4. Admin resets password (bumps DB SessionVersion) -> stale session cookie is rejected.
      await userRow.getByRole("button", { name: U.resetPassword }).click();
      const resetDialog = pageAdmin.getByRole("dialog", {
        name: U.resetTitle("E2E Resilience User"),
      });
      await resetDialog
        .getByLabel(U.temporaryPassword, { exact: true })
        .fill(`Tmp-${randomUUID()}`);
      await resetDialog.getByRole("button", { name: U.resetPassword }).click();
      await expect(
        pageAdmin.getByTestId("toast-success").filter({ hasText: U.reset }).first(),
      ).toBeVisible();

      await pageStale.goto("/");
      await pageStale.waitForURL(/\/login/);
      await expect(pageStale.getByRole("button", { name: messages.auth.signIn })).toBeVisible();
    } finally {
      if (created) {
        await pageAdmin.goto(`/settings/users?q=${username}`).catch(() => undefined);
        const row = pageAdmin
          .getByTestId("users-table")
          .getByRole("row")
          .filter({ hasText: username });
        if ((await row.count().catch(() => 0)) > 0) {
          const deact = row.getByRole("button", { name: U.deactivate });
          if ((await deact.count().catch(() => 0)) > 0) {
            await deact.click().catch(() => undefined);
            await pageAdmin
              .getByRole("dialog", { name: U.deactivateTitle("E2E Resilience User") })
              .getByRole("button", { name: U.deactivate })
              .click()
              .catch(() => undefined);
          }
        }
      }
      await ctxStale?.close();
      await ctxUser.close();
      await ctxAdmin.close();
    }
  });
});
