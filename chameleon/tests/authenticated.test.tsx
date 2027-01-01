// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://127.0.0.1:5180/console.html"}
import { test, expect } from "vitest";
import { cleanup, fireEvent, render, configure } from "@testing-library/react";
import { randomBytes } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { TOTP } from "../../backend/node_modules/otpauth/dist/otpauth.node.mjs";
import { Piicasso } from "../../sdk/index.js";
import { StudioApp } from "../src/studio/main";

// No network doubles. Supply the cookie jar and origin that Node fetch lacks.
// Keep secrets out of assertion output, including Testing Library DOM dumps.
test.runIf(process.env.PIICASSO_CHECK_STUDIO === "1")(
  "Authenticated Studio on PostgreSQL",
  async () => {
    configure({ getElementError: () => new Error("Control unavailable") });
    const origin = location.origin;
    if (origin !== "http://127.0.0.1:5180")
      throw Error("Isolated loopback only");
    const http = globalThis.fetch;
    type Jar = { cookie: string };
    const owner = { cookie: "" },
      reviewer = { cookie: "" };
    let jar: Jar = owner;
    const failures: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input), origin);
      if (url.origin !== origin) throw Error("Non-local request");
      const target = jar;
      const headers = new Headers(init?.headers);
      if (init?.credentials !== "omit" && target.cookie)
        headers.set("Cookie", target.cookie);
      if (init?.method === "POST") headers.set("Origin", origin);
      const res = await http(url, { ...init, headers });
      const session = res.headers.get("set-cookie");
      if (session) target.cookie = session.split(";")[0];
      if (!res.ok) failures.push(url.pathname + " " + res.status);
      return res;
    };
    // jsdom has no layout, scroll surface, or native modal UI.
    window.scrollTo = () => {};
    HTMLElement.prototype.scrollIntoView = () => {};
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
    window.confirm = (s) => s === "Revoke this API credential immediately?";
    const client = new Piicasso({ baseUrl: origin, timeoutMs: 12000 });
    const space = "PIICASSO Studio verification";
    const name = "studio.owner",
      password = randomBytes(30).toString("hex");
    const until = async <T,>(tag: string, check: () => T) => {
      const end = Date.now() + 9000;
      while (Date.now() < end) {
        const value = check();
        if (value) return value;
        await pause(60);
      }
      const err = document.querySelector(
        "[role=alert], .editor [role=status]",
      )?.textContent;
      throw Error(
        tag +
          " timed out. " +
          failures.slice(-4).join(", ") +
          " " +
          (err || "").slice(0, 95),
      );
    };
    const el = (selector: string) =>
      until(selector, () => document.querySelector<HTMLElement>(selector));
    const field = async (selector: string, value: string) =>
      fireEvent.change(await el(selector), { target: { value } });
    const click = async (selector: string) =>
      fireEvent.click(await el(selector));
    const press = async (name: string) => {
      const button = await until(name, () =>
        Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
          (b) =>
            !b.closest("[hidden]") &&
            !b.disabled &&
            b.textContent?.trim() === name,
        ),
      );
      fireEvent.click(button);
    };
    const txt = (part: string) =>
      until(part, () => document.body.textContent?.includes(part));
    const mount = (hash: string) => {
      history.replaceState(null, "", "/console.html" + hash);
      render(<StudioApp />);
    };
    const otp = (secret: string) => new TOTP({ secret, period: 30, digits: 6 });
    const nextCode = async (factor: TOTP, last: number) => {
      while (Math.floor(Date.now() / 30000) <= last) await pause(400);
      return factor.generate();
    };
    try {
      mount("?mode=create");
      await field("input[name=user]", name);
      await field("input[name=password]", password);
      fireEvent.submit((await el("input[name=user]")).closest("form")!);
      const factor = otp((await el(".pair code")).textContent!);
      const enrolled = Math.floor(Date.now() / 30000);
      await field("[name=code]", factor.generate());
      await press("Verify code");
      const codes = (await el(".safeCodes pre")).textContent!.split("\n");
      expect(codes.length).toBe(8);
      await click(".safeCodes button");
      await field("input[name=entry]", space);
      fireEvent.submit((await el("input[name=entry]")).closest("form")!);
      await txt("15-character minimum");
      const wid = (await client.session()).active!.id;
      const api = new Piicasso({ baseUrl: origin, workspace: wid });
      expect((await api.policies()).revisions[0].version).toBe(1);
      expect(document.querySelector(".run-profile")).toBeNull();
      console.log(
        "MFA enrollment, recovery codes, workspace creation and overview passed",
      );
      await press("Live policy");
      await field(".checkpanel input", space);
      await press("Test against live policy");
      await txt("PASS");
      await field(".editor input[type=number]", "32");
      await field(
        '.editor input[placeholder="Why should this rule change?"]',
        "Increase minimum for the Studio verification workspace",
      );
      await press("Submit for review");
      await txt("submitted for independent review");
      await press("Approvals");
      await txt("Increase minimum for the Studio verification workspace");
      await field('[aria-label="Search loaded requests"]', "minimum");
      await el(".requests article");
      expect(document.body.textContent!.includes("Approve and activate")).toBe(
        false,
      );
      console.log(
        "Live evaluation, proposal, approval queue and author controls passed",
      );
      await press("Simulator");
      await field("#length", "32");
      await field('[aria-label="Candidate 1"]', space);
      await press("Add candidate");
      await field('[aria-label="Candidate 2"]', name);
      await press("Compare with live policy");
      await txt("1 changed vs live v1");
      const download = (await el(".actions a[download]")).getAttribute("href")!;
      const report = JSON.parse(decodeURIComponent(download.split(",")[1]));
      expect(report.results.map((r: any) => [r.live, r.decision])).toEqual([
        ["Allow", "Block"],
        ["Block", "Block"],
      ]);
      expect(JSON.stringify(report).includes(space)).toBe(false);
      expect(
        ((await el('[aria-label="Candidate 1"]')) as HTMLInputElement).value
          .length,
      ).toBe(0);
      await press("Changes only (1)");
      expect(
        document.querySelectorAll(".cases .row:not(.headings)").length,
      ).toBe(1);
      await press("History");
      await txt("Changes from live v1");
      await press("Reuse these rules");
      await el("#length");
      expect(
        (document.querySelector("#length") as HTMLInputElement).value,
      ).toBe("32");
      await press("SDK");
      await press("Propose");
      await txt("author.propose");
      await press("Review");
      await txt("reviewer.approve");
      await press("Evaluate");
      await txt("client.evaluate");
      expect((await fetch(origin + "/openapi.yaml")).ok).toBe(true);
      console.log(
        "Real policy preview, private export, filtering, history, reuse and SDK guide passed",
      );
      await click('a[href="#workspace/keys"]');
      await field('[aria-label="Credential scope"]', "evaluate");
      await field('[aria-label="Key name"]', "Studio verification");
      await press("Create API key");
      const key = (await el(".issued code")).textContent!;
      const keyed = new Piicasso({ baseUrl: origin, apiKey: key });
      expect((await keyed.evaluate(space)).decision).toBe("Allow");
      await expect(keyed.policies()).rejects.toMatchObject({ status: 403 });
      await press("Revoke key");
      await until("revocation", () => !document.querySelector(".issued"));
      await expect(keyed.evaluate(space)).rejects.toMatchObject({
        status: 401,
      });
      await click('a[href="#workspace/members"]');
      await field('[aria-label="Assigned role for invitation"]', "reviewer");
      await press("Create invitation code");
      const invite = (await el(".issued code")).textContent!;
      await press("Dismiss");
      cleanup();
      jar = reviewer;
      const challenge = await client.signup(
        "studio.reviewer",
        randomBytes(30).toString("hex"),
      );
      await client.verify(
        challenge.challenge,
        otp(challenge.secret!).generate(),
      );
      expect((await client.joinWorkspace(invite)).active?.role).toBe(
        "reviewer",
      );
      await expect(
        api.preview(1, report.policy, [space]),
      ).rejects.toMatchObject({ status: 403 });
      mount("#simulator");
      await txt("Candidate access required");
      await press("Approvals");
      await press("Approve and activate");
      await field(
        "dialog[open] input",
        "Confirm the minimum verified with the Rust policy service",
      );
      await click("dialog[open] button.primary");
      await txt("Version 2 is now active");
      expect((await api.policies()).revisions[0].version).toBe(2);
      console.log(
        "Scoped key, revocation, invitation, reviewer access and independent approval passed",
      );
      cleanup();
      const enroll = async (role: "author" | "viewer") => {
        jar = owner;
        const ticket = await api.invite(role);
        jar = { cookie: "" };
        const challenge = await client.signup(
          "studio." + role,
          randomBytes(30).toString("hex"),
        );
        await client.verify(
          challenge.challenge,
          otp(challenge.secret!).generate(),
        );
        expect((await client.joinWorkspace(ticket.code)).active?.role).toBe(
          role,
        );
        return jar;
      };
      await enroll("viewer");
      mount("#live");
      await el(".editor fieldset[disabled]");
      expect(document.querySelector(".checkpanel form")).toBeNull();
      await press("Overview");
      await txt("Your activity");
      await expect(api.audit("workspace")).rejects.toMatchObject({
        status: 403,
      });
      await expect(api.evaluate(space)).rejects.toMatchObject({ status: 403 });
      await expect(
        api.preview(2, report.policy, [space]),
      ).rejects.toMatchObject({ status: 403 });
      cleanup();
      await client.logout();
      await enroll("author");
      const live = (await api.policies()).revisions[0];
      const propose = async (minimum: number) =>
        api.propose(
          live.version,
          { ...live.config, policy: { ...live.config.policy, minimum } },
          "Review the change in minimum length for " + space,
        );
      const withdraw = await propose(31);
      mount("#approvals");
      await press("Withdraw request");
      await field("dialog[open] input", "Keep the approved minimum length");
      await click("dialog[open] button.primary");
      await txt("marked Withdrawn");
      expect(
        (await api.changes({ status: "withdrawn" })).items.some(
          (r) => r.id === withdraw.id,
        ),
      ).toBe(true);
      cleanup();
      const reject = await propose(30);
      await expect(
        api.approve(reject.id, "Author cannot accept change"),
      ).rejects.toMatchObject({ status: 403 });
      await client.logout();
      jar = reviewer;
      mount("#approvals");
      await press("Reject request");
      await field(
        "dialog[open] input",
        "Current approved rules should remain in effect",
      );
      await click("dialog[open] button.primary");
      await txt("marked Rejected");
      expect(
        (await api.changes({ status: "rejected" })).items.some(
          (r) => r.id === reject.id,
        ),
      ).toBe(true);
      expect((await api.policies()).revisions[0].version).toBe(2);
      cleanup();
      await client.logout();
      console.log(
        "Real viewer denials, author withdrawal, separate rejection and unchanged publication passed",
      );
      jar = owner;
      await expect(
        api.preview(1, report.policy, [space]),
      ).rejects.toMatchObject({ status: 409 });
      expect((await api.evaluate(space)).decision).toBe("Block");
      mount("#workspace/audit");
      await txt("Policy approved");
      await txt("Policy rejected");
      await txt("Policy withdrawn");
      await field('[aria-label="Search this page of events"]', "approved");
      await el(".auditRow");
      await click('a[href="#workspace/members"]');
      await field('[aria-label="Find a member or role"]', "reviewer");
      await txt("studio.reviewer");
      await click('a[href="#workspace/recovery"]');
      await field(
        "#Recovery-codes [name=code]",
        await nextCode(factor, enrolled),
      );
      const rotated = Math.floor(Date.now() / 30000);
      await press("Replace recovery codes");
      const fresh = (await el(".safeCodes pre")).textContent!.split("\n");
      expect(fresh.length === 8 && fresh.every((c) => !codes.includes(c))).toBe(
        true,
      );
      cleanup();
      const other = (
        await client.createWorkspace("PIICASSO isolation verification")
      ).active!;
      await expect(api.policies()).rejects.toMatchObject({ status: 403 });
      expect(
        (
          await new Piicasso({
            baseUrl: origin,
            workspace: other.id,
          }).policies()
        ).revisions[0].version,
      ).toBe(1);
      await client.switchWorkspace(wid);
      await client.logout();
      mount("");
      await field("input[name=user]", name);
      await field("input[name=password]", password);
      fireEvent.submit((await el("input[name=user]")).closest("form")!);
      await el("[name=code]");
      await field("[name=code]", await nextCode(factor, rotated));
      await press("Verify code");
      await txt("32-character minimum");
      await click(".workspaceButton");
      await el("#active-workspace");
      await txt("Sign out");
      cleanup();
      await client.logout();
      console.log(
        "Post-approval enforcement, audit log, recovery rotation, isolation and MFA re-login passed",
      );
    } finally {
      cleanup();
      globalThis.fetch = http;
    }
  },
);
