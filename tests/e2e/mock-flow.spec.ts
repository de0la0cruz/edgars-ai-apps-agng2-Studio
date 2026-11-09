import { expect, test } from "@playwright/test";

test("connect → sync → find → chat → synthesize → approve → write", async ({ page }) => {
  const health = await page.request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({
    status: "ok",
    mode: "mock",
    checks: {
      web: "ok",
      worker: "mock",
      postgres: "mock",
      migrations: "mock",
      redis: "mock",
      dropbox: "mock",
      openai: "mock",
    },
  });

  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "Enter the private workspace" })).toBeVisible();
  const anonymousCloudControl = await page.request.get("/api/cloud-control");
  expect(anonymousCloudControl.status()).toBe(401);
  await page.getByRole("button", { name: "Sign in to demo workspace" }).click();
  await expect(page).toHaveURL(/\/corpus$/u);

  await page.getByRole("link", { name: "Cloud Control" }).click();
  await expect(page.getByRole("heading", { name: "Cloud Control" })).toBeVisible();
  await expect(
    page.getByText(/TEST-ONLY ADAPTER — no Netlify, Supabase, member, Storage, bridge/iu),
  ).toBeVisible();
  await expect(page.getByText("Provider-free · disabled", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume claims" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Resume provider spending" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Resume provider spending" })).toBeDisabled();
  const missingCsrf = await page.evaluate(async () => {
    const response = await fetch("/api/cloud-control", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    return { status: response.status, body: (await response.json()) as { code?: string } };
  });
  expect(missingCsrf).toMatchObject({ status: 403, body: { code: "csrf_invalid" } });
  await page.getByRole("button", { name: "Refresh snapshot" }).click();
  await expect(page.getByText("The bounded local queue snapshot was refreshed.")).toBeVisible();
  await page.getByRole("link", { name: "Corpus" }).click();

  await page.getByRole("button", { name: "Connect mock Dropbox" }).click();
  await expect(page.getByText("Private AG:NG Dropbox")).toBeVisible();
  await page.getByRole("checkbox", { name: /I understand selected content/iu }).check();
  await page.getByRole("button", { name: "Confirm boundaries" }).click();
  await page.getByRole("button", { name: "Synchronize 3 files" }).click();
  await expect(page.getByText("3 searchable / 3 discovered")).toBeVisible();
  await expect(page.getByRole("button", { name: "Synchronize again" })).toBeVisible();

  await page.getByRole("button", { name: "Exact database" }).click();
  await expect(
    page.getByText("Phenomenological_Differential_Topologics_Regex_Database.json", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("id:agng-regex-database", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Chat" }).click();
  await expect(page.getByText("3 revisions authorized before retrieval")).toBeVisible();
  await page.getByRole("button", { name: "Ask selected sources" }).click();
  const conversation = page.getByLabel("Source-grounded conversation");
  await expect(conversation.getByText(/standard axiomatic name is/iu)).toBeVisible();
  await expect(conversation.getByText("AntiGod_in_NotGod", { exact: true })).toBeVisible();
  await expect(conversation.getByText(/marking transcendent difference/iu)).toBeVisible();
  await expect(
    page
      .getByLabel("Retrieval controls and trace")
      .getByText("Canonical naming rule", { exact: true }),
  ).toBeVisible();
  const citation = page.getByRole("button", { name: /Dropbox rev c7730916/iu });
  await expect(citation).toBeVisible();
  await citation.click();
  await expect(
    page.getByRole("heading", { name: "Phenomenological_Differential_Topologics_Regex_Guide.md" }),
  ).toBeVisible();
  const sourceDrawer = page.getByLabel("Phenomenological_Differential_Topologics_Regex_Guide.md");
  await expect(sourceDrawer.getByText(/lines 42/iu)).toBeVisible();
  await sourceDrawer.getByRole("button", { name: "Close" }).click();

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Disable and pause Phase 7" }).click();
  await expect(page.getByText(/Phase 7 is inert/iu)).toBeVisible();
  await expect(page.getByText("Inert", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Synthesize" }).click();
  await page.getByRole("button", { name: /^Synthesis An integrated/iu }).click();
  await expect(page.getByText(/Corpus Artifact is disabled/iu)).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate Corpus Artifact" })).toBeDisabled();

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Enable and resume Phase 7" }).click();
  await expect(page.getByText(/Phase 7 is enabled/iu)).toBeVisible();
  await page.getByRole("link", { name: "Synthesize" }).click();
  await page.getByRole("button", { name: /^Synthesis An integrated/iu }).click();
  await page.getByRole("button", { name: "Generate Corpus Artifact" }).click();
  await expect(page.getByRole("heading", { name: "Citation-validated draft" })).toBeVisible();
  await expect(page.getByText("Reconstructable run")).toBeVisible();
  await page.getByText("Inspect provenance manifest").click();
  await expect(page.getByText(/baseDatabaseSha256/iu)).toBeVisible();
  await expect(page.getByText(/corpus17-context\.v2/iu)).toBeVisible();
  await page.getByRole("button", { name: "Approve frozen draft" }).click();
  await expect(page.getByText("Owner approved · save pending")).toBeVisible();
  await page.getByRole("button", { name: "Save approved artifact" }).click();
  await expect(page.getByText(/with adjacent manifest/iu)).toBeVisible();

  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByText("Mock artifacts currently retained:")).toBeVisible();
  await expect(page.getByText("2", { exact: true })).toBeVisible();
});
