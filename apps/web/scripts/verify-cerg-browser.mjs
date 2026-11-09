// Local browser verification. A real generation requires the explicit --live-run flag.
// No trace/video capture: the launch fragment contains a private owner capability.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const origin = "http://127.0.0.1:3000";
const output = "/Users/edgardelacruz/Documents/Codex/2026-10-29/dow/work/cerg-browser-verification";
const live = process.argv.includes("--live-run");
const sources = [
  "RASe Aphorisms — Cycle4 ASTsp Structure.txt",
  "RASe Aphorisms — Cycle6 Spark Fusion.txt",
];
const question =
  "Compare the specific descriptions of a parser census in Cycle4 and instruments that share their input in Cycle6. State what each source says with its qualifications, and distinguish that report from any interpretation. Use the alternative and counterpressure to identify limits of this comparison.";
const report = {
  mode: live ? "real-browser-generation" : "read-only-browser-verification",
  newGenerationDispatched: false,
  startedAt: new Date().toISOString(),
  checks: {},
};
await mkdir(output, { recursive: true, mode: 0o700 });
async function save(filename, value) {
  const temporary = path.join(output, filename + ".tmp");
  await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await rename(temporary, path.join(output, filename));
}
const capability = JSON.parse(
  await readFile(path.join(root, "runtime/studio-web/OWNER_CAPABILITY.json"), "utf8"),
).capability;
assert.match(capability, /^[A-Za-z0-9_-]{43}$/u);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  baseURL: origin,
  viewport: { width: 1440, height: 1050 },
});
const page = await context.newPage();
let pageErrorCount = 0;
page.on("pageerror", () => {
  pageErrorCount += 1;
});
async function api(url, options = {}) {
  return context.request.fetch(origin + "/api/cerg" + url, options);
}
async function detail(id) {
  const response = await api("/jobs/" + encodeURIComponent(id));
  assert.equal(response.status(), 200);
  return (await response.json()).job;
}
try {
  assert.equal((await api("/sources")).status(), 401);
  assert.equal(
    (
      await context.request.get(origin + "/api/state", {
        headers: { Cookie: "agng_mock_session=authenticated" },
      })
    ).status(),
    404,
  );
  assert.equal(
    (await api("/sources", { headers: { Cookie: "agng_mock_session=authenticated" } })).status(),
    401,
  );
  report.checks.mockCannotAuthorizeLiveData = true;
  await page.goto(origin + "/studio#capability=" + capability);
  await page
    .getByRole("heading", { name: "Source archive", exact: true })
    .waitFor({ timeout: 60_000 });
  assert.equal(new URL(page.url()).hash, "");
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  const sessionResponse = await api("/session");
  assert.equal(sessionResponse.status(), 200);
  const session = await sessionResponse.json();
  const runtimeResponse = await api("/runtime");
  assert.equal(runtimeResponse.status(), 200);
  const runtime = await runtimeResponse.json();
  assert.equal(runtime.ready, true);
  assert.equal(runtime.verifiedInstallation, true);
  assert.equal(
    (await api("/jobs", { method: "POST", headers: { Origin: origin }, data: {} })).status(),
    403,
  );
  assert.equal(
    (
      await api("/jobs", {
        method: "POST",
        headers: { Origin: "https://untrusted.example", "x-csrf-token": session.csrfToken },
        data: {},
      })
    ).status(),
    403,
  );
  assert.equal(
    (await api("/sources", { headers: { Origin: "https://untrusted.example" } })).status(),
    403,
  );
  report.checks.ownerSessionAndCsrf = true;
  const inventory = await (await api("/sources")).json();
  assert.ok(inventory.selectableCount >= 2 && inventory.pendingCount > 0);
  assert.equal(inventory.sources.length, inventory.selectableCount + inventory.pendingCount);
  assert.ok(!JSON.stringify(inventory).includes("/Users/"));
  report.checks.inventory = {
    total: inventory.sources.length,
    selectable: inventory.selectableCount,
    pending: inventory.pendingCount,
  };
  await page.getByRole("button", { name: "Pending", exact: true }).click();
  const pendingBoxes = page.getByRole("checkbox");
  assert.ok((await pendingBoxes.count()) > 0);
  assert.equal(await pendingBoxes.first().isDisabled(), true);
  await page.getByRole("button", { name: "All files", exact: true }).click();
  const history = await (await api("/jobs")).json();
  const accepted = history.jobs.find((job) => job.status === "complete" && job.resultAvailable);
  assert.ok(accepted, "The installation's verified canary must be available as saved history.");
  await page.goto(origin + "/studio?run=" + encodeURIComponent(accepted.id));
  await page.getByTestId("accepted-result").waitFor({ timeout: 60_000 });
  const savedResult = await (await api("/jobs/" + accepted.id + "/result")).json();
  assert.equal(savedResult.verified, true);
  assert.ok(savedResult.citations.length > 0);
  assert.ok(!JSON.stringify(savedResult).includes("/Users/"));
  await page.getByRole("button", { name: "View source evidence", exact: true }).click();
  await page.getByRole("dialog", { name: "Exact source evidence" }).waitFor();
  await page.screenshot({ path: path.join(output, "source-evidence.png"), fullPage: false });
  await page.getByRole("button", { name: "Close evidence", exact: true }).click();
  report.checks.acceptedResult = {
    runId: accepted.runId,
    citations: savedResult.citations.length,
    noPrivatePaths: true,
  };
  await page.screenshot({ path: path.join(output, "studio-desktop.png"), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("heading", { name: "Source archive", exact: true }).waitFor();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert.equal(overflow, false);
  await page.screenshot({ path: path.join(output, "studio-mobile.png"), fullPage: false });
  report.checks.responsiveLayout = true;
  await page.getByRole("button", { name: "View source evidence", exact: true }).click();
  await page.getByRole("dialog", { name: "Exact source evidence" }).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
    false,
  );
  await page.screenshot({ path: path.join(output, "studio-mobile-evidence.png"), fullPage: false });
  await page.getByRole("button", { name: "Close evidence", exact: true }).click();
  report.checks.mobileEvidenceInteraction = true;
  await page.setViewportSize({ width: 1440, height: 1050 });

  if (live) {
    const intentPath = path.join(output, "live-intent.json");
    let intent;
    try {
      intent = JSON.parse(await readFile(intentPath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    let job;
    if (intent?.jobId) {
      job = await detail(intent.jobId);
    } else if (intent?.payload) {
      // Reconcile an interrupted test with the exact durable idempotency key.
      const response = await api("/jobs", {
        method: "POST",
        headers: { Origin: origin, "x-csrf-token": session.csrfToken },
        data: intent.payload,
      });
      assert.ok([200, 202].includes(response.status()));
      job = (await response.json()).job;
    } else {
      assert.equal(
        history.activeJobId,
        null,
        "A host job is already active; do not start another verification run.",
      );
      for (const name of sources) {
        await page.getByTestId("source-search").fill(name);
        await page.getByRole("checkbox", { name, exact: true }).check();
      }
      await page.getByTestId("source-search").fill("");
      await page.locator("#cerg-question").fill(question);
      await page.route("**/api/cerg/jobs", async (route) => {
        if (route.request().method() === "POST") {
          const payload = route.request().postDataJSON();
          intent = { payload, preparedAt: new Date().toISOString() };
          // Create before dispatch, preserving the browser's actual idempotency key.
          await writeFile(intentPath, JSON.stringify(intent, null, 2) + "\n", {
            flag: "wx",
            mode: 0o600,
          });
        }
        await route.continue();
      });
      const responsePromise = page.waitForResponse(
        (response) =>
          response.url() === origin + "/api/cerg/jobs" && response.request().method() === "POST",
        { timeout: 60_000 },
      );
      await page.getByRole("button", { name: "Start a run", exact: true }).click();
      const response = await responsePromise;
      assert.ok([200, 202].includes(response.status()));
      job = (await response.json()).job;
      await page.unroute("**/api/cerg/jobs");
      report.newGenerationDispatched = true;
    }
    intent.jobId = job.id;
    intent.runId = job.runId;
    await save("live-intent.json", intent);
    const duplicate = await api("/jobs", {
      method: "POST",
      headers: { Origin: origin, "x-csrf-token": session.csrfToken },
      data: intent.payload,
    });
    assert.equal(duplicate.status(), 200);
    const duplicateBody = await duplicate.json();
    assert.equal(duplicateBody.job.id, job.id);
    assert.equal(duplicateBody.reused, true);
    const conflict = await api("/jobs", {
      method: "POST",
      headers: { Origin: origin, "x-csrf-token": session.csrfToken },
      data: { ...intent.payload, question: intent.payload.question + " Changed." },
    });
    assert.equal(conflict.status(), 409);
    report.checks.idempotency = true;
    await page.goto(origin + "/studio?run=" + encodeURIComponent(job.id));
    await page
      .getByRole("heading", { name: "Run progress", exact: true })
      .waitFor({ timeout: 60_000 });
    report.checks.reloadReattached = true;
    const deadline = Date.now() + 30 * 60 * 1000;
    let prior = "";
    while (Date.now() < deadline) {
      job = await detail(job.id);
      const state = JSON.stringify({
        status: job.status,
        stage: job.activeStage,
        completed: job.completedStages.length,
      });
      if (state !== prior) {
        process.stdout.write(state + "\n");
        prior = state;
      }
      await save("live-progress.json", {
        jobId: job.id,
        runId: job.runId,
        status: job.status,
        activeStage: job.activeStage,
        completedStages: job.completedStages,
        hold: job.hold,
        observedAt: new Date().toISOString(),
      });
      if (["complete", "hold"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    report.liveRun = {
      jobId: job.id,
      runId: job.runId,
      status: job.status,
      completedStages: job.completedStages,
      hold: job.hold,
    };
    if (job.status === "complete") {
      const finalResponse = await api("/jobs/" + job.id + "/result");
      assert.equal(finalResponse.status(), 200);
      const result = await finalResponse.json();
      assert.equal(result.verified, true);
      assert.ok(result.citations.length > 0);
      assert.equal(job.completedStages.length, 9);
      await page.getByTestId("accepted-result").waitFor({ timeout: 60_000 });
      await page.reload();
      await page.getByTestId("accepted-result").waitFor({ timeout: 60_000 });
      assert.equal((await detail(job.id)).status, "complete");
      assert.equal(
        (await page.getByTestId("accepted-result").innerText()).includes("&#x27;"),
        false,
      );
      report.checks.apostrophesRenderedCorrectly = true;
      report.liveRun.citations = result.citations.length;
      report.liveRun.resultProjectionSha256 = createHash("sha256")
        .update(JSON.stringify(result))
        .digest("hex");
      report.checks.completedReplay = true;
      await page
        .getByTestId("run-progress")
        .evaluate((element) => element.scrollIntoView({ block: "start" }));
      await page.screenshot({ path: path.join(output, "live-complete.png"), fullPage: false });
    } else if (job.status === "hold") {
      assert.equal(job.resultAvailable, false);
      assert.ok((await api("/jobs/" + job.id + "/result")).status() >= 400);
      report.checks.holdDoesNotExposeDraft = true;
      await page.screenshot({ path: path.join(output, "live-hold.png"), fullPage: false });
    } else {
      throw new Error(
        "The live job exceeded the verification observation window; no retry was dispatched.",
      );
    }
  }
  assert.equal(pageErrorCount, 0);
  report.checks.noBrowserRuntimeErrors = true;
  report.passed = true;
} catch (error) {
  report.passed = false;
  // Only assert messages authored here are safe to report; never dump request details.
  report.failure =
    error.name === "AssertionError"
      ? "A browser verification assertion failed."
      : "Browser verification did not finish.";
  process.stderr.write(report.failure + "\n");
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  await save(live ? "live-report.json" : "read-only-report.json", report);
  await context.close();
  await browser.close();
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
