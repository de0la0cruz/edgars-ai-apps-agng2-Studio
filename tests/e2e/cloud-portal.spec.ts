import { expect, test, type Page } from "@playwright/test";

const COLD_ROUTE_TIMEOUT_MS = 45_000;

async function openWorkspaceRoute(
  page: Page,
  linkName: string,
  route: string,
  headingName: string,
) {
  await page.getByRole("link", { name: linkName, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${route}$`, "u"), {
    timeout: COLD_ROUTE_TIMEOUT_MS,
  });
  await expect(page.getByRole("heading", { name: headingName, exact: true })).toBeVisible({
    timeout: COLD_ROUTE_TIMEOUT_MS,
  });
}

test("member portal stays conspicuously provider-free and excludes owner authority", async ({
  page,
}) => {
  test.setTimeout(180_000);

  await page.goto("/sign-in");
  await expect(
    page.getByText(/DETERMINISTIC MOCK · no Identity, Supabase, bridge/iu),
  ).toBeVisible();
  await page.getByLabel("Email").fill("member@example.invalid");
  await page.getByLabel("Password").fill("provider-free-test-password");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/workspace\/dashboard$/u);
  await expect(
    page.getByText("Owner station offline · processing will resume when available"),
  ).toBeVisible();
  await expect(page.getByText(/current provider allowance is zero/iu)).toBeVisible();
  await expect(page.getByText(/No Corpus sync · no Dropbox writes/iu)).toBeVisible();

  await openWorkspaceRoute(page, "Chat / Ask", "/workspace/chat", "Chat / Ask");
  await expect(page.getByRole("button", { name: "Queue bounded question" })).toBeDisabled();
  await expect(page.getByText(/owner private corpus is unavailable by default/iu)).toBeVisible();

  await openWorkspaceRoute(page, "Generate", "/workspace/generate", "Generate");
  await expect(page.getByRole("button", { name: "Queue artifact request" })).toBeDisabled();
  await expect(
    page.getByText(/does not grant artifact approval or any Dropbox write/iu),
  ).toBeVisible();

  await openWorkspaceRoute(page, "Settings", "/workspace/settings", "Settings");
  await expect(page.getByRole("button", { name: "Prepare my export" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Request deletion" })).toBeDisabled();
  await expect(
    page.getByText(/No local, provider, corpus, bridge, or cross-user setting/iu),
  ).toBeVisible();

  await expect(page.getByRole("link", { name: /Cloud Control/iu })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Corpus/iu })).toHaveCount(0);
});
