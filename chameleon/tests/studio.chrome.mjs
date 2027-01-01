// Run via node backend/studio-check.mjs --chrome. Operates exclusively through the UI.
// Use ephemeral browser contexts so roles keep independent cookies and storage.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { TOTP } from "../../backend/node_modules/otpauth/dist/otpauth.node.mjs";

if (process.env.PIICASSO_CHECK_STUDIO !== "1")
  throw Error("Use the isolated Studio launcher");
const base = "http://127.0.0.1:5180/console.html";
const space = "PIICASSO Studio verification";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
let step = "initialization";
const check = (s) => {
  step = s;
  console.log(s);
};
const btn = (p, name) => p.getByRole("button", { name, exact: true });
const click = (p, name) => btn(p, name).click();
const visible = (p, text) =>
  p.getByText(text, { exact: false }).first().waitFor();
const setting = (p, area) =>
  p
    .locator('a[href="#workspace/' + area + '"]')
    .first()
    .click();
const noOverflow = async (p) => {
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
};
async function enroll(role, invite) {
  check("Enroll " + role + " with MFA");
  const context = await browser.newContext({
    viewport:
      role === "viewer"
        ? { width: 375, height: 812 }
        : { width: 1366, height: 860 },
    reducedMotion: role === "viewer" ? "reduce" : "no-preference",
  });
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  p.on("pageerror", () => errors.push(role + " uncaught exception"));
  p.on("response", (r) => {
    if (r.status() >= 400)
      errors.push(
        role + " HTTP " + r.status() + " " + new URL(r.url()).pathname,
      );
  });
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(role + " console error");
  });
  await p.goto(base + "?mode=create");
  await p.locator("[name=user]").fill("studio." + role);
  await p.locator("[name=password]").fill(randomBytes(30).toString("hex"));
  await click(p, "Continue");
  await p.locator(".pair summary").click();
  const otp = new TOTP({
    secret: await p.locator(".pair code").innerText(),
    period: 30,
    digits: 6,
  });
  await p.locator("[name=code]").fill(otp.generate());
  await click(p, "Verify code");
  assert.equal(
    new Set((await p.locator(".safeCodes pre").innerText()).split("\n")).size,
    8,
  );
  await p.locator(".safeCodes button").click();
  if (invite) await p.locator(".joinTabs button").last().click();
  await p.locator("[name=entry]").fill(invite || space);
  await p.locator("form:has([name=entry]) button.primary").click();
  await visible(p, "15-character minimum");
  await noOverflow(p);
  return p;
}
async function propose(p, n) {
  check("Submit minimum length " + n);
  await click(p, "Live policy");
  await p.locator(".editor input[type=number]").fill(String(n));
  await p
    .getByPlaceholder("Why should this rule change?")
    .fill("Set minimum length to " + n + " for " + space);
  await click(p, "Submit for review");
  await visible(p, "submitted for independent review");
  await click(p, "Approvals");
  await p
    .locator(".requests article")
    .filter({ hasText: "Set minimum length to " + n })
    .waitFor();
}
async function decide(p, action, result) {
  check(action);
  const trigger = btn(p, action);
  await trigger.click();
  const reason = p.locator("dialog[open] input");
  await reason.waitFor();
  assert.ok(await reason.evaluate((e) => document.activeElement === e));
  await p.keyboard.press("Escape");
  await reason.waitFor({ state: "hidden" });
  assert.ok(await trigger.evaluate((e) => document.activeElement === e));
  await trigger.click();
  await reason.fill("Independent review of the minimum length for " + space);
  await p.locator("dialog[open] button.primary").click();
  await visible(p, result);
}
async function readOnly(p) {
  await click(p, "Live policy");
  await p.locator(".editor fieldset[disabled]").waitFor();
  assert.equal(
    await p.locator(".checkpanel form, .editor input:enabled").count(),
    0,
  );
  assert.equal(await btn(p, "Submit for review").count(), 0);
  await click(p, "Simulator");
  await visible(p, "Candidate access required");
  await click(p, "History");
  await visible(p, "View live policy");
  await noOverflow(p);
}
try {
  const owner = await enroll("owner");
  check("Normal motion, guide and workspace invitations");
  await owner.waitForFunction(
    () => document.querySelector("video.dial")?.currentTime > 0,
  );
  await click(owner, "Open Policy Studio guide");
  await owner.locator("dialog[open]").waitFor();
  await owner.keyboard.press("Escape");
  await owner.locator(".workspaceButton").click();
  await setting(owner, "members");
  const invite = async (role) => {
    await owner.locator("#invite-role").selectOption(role);
    await click(owner, "Create invitation code");
    const code = await owner.locator(".issued code").innerText();
    await click(owner, "Dismiss");
    return code;
  };
  const author = await enroll("author", await invite("author"));
  const reviewer = await enroll("reviewer", await invite("reviewer"));
  const viewer = await enroll("viewer", await invite("viewer"));
  check("Mobile layout and reduced motion");
  await viewer.waitForFunction(
    () => document.querySelector("img.dial")?.naturalWidth > 0,
  );
  assert.equal(await viewer.locator("video.dial").count(), 0);
  await readOnly(viewer);
  await readOnly(reviewer);
  check("Owner role changes and audit attribution");
  await owner.reload();
  const role = owner.getByLabel("Assigned role for studio.viewer", {
    exact: true,
  });
  for (const value of ["author", "viewer"]) {
    owner.once("dialog", (d) => d.accept());
    const saved = owner.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().startsWith("http://127.0.0.1:5180/v1/"),
    );
    await role.selectOption(value);
    assert.ok((await saved).ok());
    await owner.reload();
    await owner.waitForFunction(
      (v) =>
        document.querySelector(
          'select[aria-label="Assigned role for studio.viewer"]',
        )?.value === v,
      value,
    );
  }
  await setting(owner, "audit");
  await owner.getByLabel("Search this page of events").fill("studio.viewer");
  await owner
    .locator(".auditRow")
    .filter({ hasText: "Viewer role assigned" })
    .filter({ hasText: "studio.viewer" })
    .waitFor();
  await visible(owner, "Author role assigned");
  check("Evaluation key lifecycle");
  await setting(owner, "keys");
  await owner.getByLabel("Credential scope").selectOption("evaluate");
  await owner
    .getByLabel("Key name", { exact: true })
    .fill("Policy Studio verification");
  await click(owner, "Create API key");
  await owner.locator(".issued code").waitFor();
  owner.once("dialog", (d) => d.accept());
  await click(owner, "Revoke key");
  await owner.locator(".issued").waitFor({ state: "hidden" });
  check("Simulator validation, rendering, export and private run history");
  await click(author, "Simulator");
  await click(author, "Compare with live policy");
  await visible(author, "Enter a value for each candidate");
  await author.locator("#length").focus();
  await author.keyboard.press("End");
  await author.getByLabel("Candidate 1", { exact: true }).fill(space);
  await click(author, "Compare with live policy");
  await visible(author, "1 changed vs live v1");
  await author.waitForFunction(
    () => document.querySelector("video.dial")?.currentTime > 1,
  );
  assert.equal(
    await author
      .locator(".results svg text")
      .filter({ hasText: /^CANDIDATE$/ })
      .count(),
    1,
  );
  assert.equal(
    await author.getByLabel("Candidate 1", { exact: true }).inputValue(),
    "",
  );
  const exported = author.waitForEvent("download");
  await author.getByText("Export JSON", { exact: true }).click();
  const content = await readFile(await (await exported).path(), "utf8");
  assert.ok(!content.includes(space));
  assert.equal(JSON.parse(content).results[0].decision, "Block");
  await click(author, "History");
  await visible(author, "Changes from live v1");
  await click(author, "Reuse these rules");
  assert.equal(await author.locator("#length").inputValue(), "128");
  await click(author, "SDK");
  for (const [tab, sample] of [
    ["Propose", "author.propose"],
    ["Review", "reviewer.approve"],
    ["Evaluate", "client.evaluate"],
  ]) {
    await click(author, tab);
    await visible(author, sample);
  }
  await propose(author, 30);
  await decide(author, "Withdraw request", "marked Withdrawn");
  await propose(author, 31);
  await click(reviewer, "Approvals");
  await reviewer.getByLabel("Search loaded requests").fill("studio.author");
  await decide(reviewer, "Reject request", "marked Rejected");
  const status = reviewer.getByLabel("Filter change requests by status");
  await status.selectOption("rejected");
  await reviewer.locator(".decision.rejected").waitFor();
  await propose(author, 32);
  await status.selectOption("pending");
  await click(viewer, "Approvals");
  await visible(viewer, "Set minimum length to 32");
  assert.equal(await viewer.locator(".requests article button").count(), 0);
  await decide(reviewer, "Approve and activate", "Version 2 is now active");
  check("Published version and live enforcement");
  await click(viewer, "Overview");
  await visible(viewer, "32-character minimum");
  await noOverflow(viewer);
  await click(owner, "Live policy");
  await owner.locator(".checkpanel input").fill(space);
  await click(owner, "Test against live policy");
  await owner.locator(".verdict .Block").waitFor();
  check("Workspace isolation and session cleanup");
  await owner.locator(".workspaceButton").click();
  const original = await owner.locator("#active-workspace").inputValue();
  await owner
    .getByLabel("Create a workspace", { exact: true })
    .fill("PIICASSO isolation verification");
  await click(owner, "Create workspace");
  await visible(owner, "15-character minimum");
  await owner.locator(".workspaceButton").click();
  await owner.locator("#active-workspace").selectOption(original);
  await visible(owner, "32-character minimum");
  for (const page of [owner, author, viewer, reviewer]) {
    await page.locator(".workspaceButton").click();
    await click(page, "Sign out");
    await btn(page, "Create account").waitFor();
  }
  assert.deepEqual(errors, []);
  console.log("Chrome workflows passed");
} catch (err) {
  // Avoid Playwright call logs containing credentials or recovery material.
  console.error(
    "Failed at",
    step,
    err.name,
    err.stack
      ?.split("\n")
      .filter((l) => l.includes("studio.chrome.mjs:"))
      .join("\n"),
    errors,
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
