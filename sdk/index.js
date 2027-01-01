import { valid } from "./policy.js";
export class PiicassoError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "PiicassoError";
    this.status = status;
  }
}
const invalid = () => {
  throw new PiicassoError("Invalid API response");
};
const decision = (d) => ["Allow", "Review", "Block"].includes(d);
const settings = (p) =>
  p &&
  Number.isInteger(p.minimum) &&
  p.minimum >= 8 &&
  p.minimum <= 128 &&
  typeof p.common === "boolean" &&
  typeof p.organization === "boolean";
const config = (c) =>
  settings(c?.policy) &&
  Array.isArray(c.terms) &&
  c.terms.every((s) => typeof s === "string");
const revision = (r) =>
  Number.isSafeInteger(r?.version) &&
  r.version > 0 &&
  Number.isSafeInteger(r.created) &&
  config(r.config);
export class Piicasso {
  #key;
  #workspace;
  #url;
  #timeout;
  constructor({
    baseUrl = "http://127.0.0.1:8790",
    timeoutMs = 5000,
    apiKey,
    workspace,
  } = {}) {
    const url = new URL(baseUrl);
    if (
      url.username ||
      url.password ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
      )
    )
      throw new PiicassoError("Use HTTPS or loopback");
    this.#url = url.origin;
    this.#key = apiKey;
    this.#workspace = workspace;
    this.#timeout = timeoutMs;
  }
  async #request(path, body) {
    try {
      const headers = { Accept: "application/json", "X-Piicasso": "1" };
      const workspace = this.#workspace;
      if (workspace) headers["X-Workspace"] = workspace;
      if (body) headers["Content-Type"] = "application/json";
      if (this.#key && path !== "simulations")
        headers.Authorization = "Bearer " + this.#key;
      const res = await fetch(this.#url + "/v1/" + path, {
        method: body ? "POST" : "GET",
        headers,
        body: body ? JSON.stringify(body) : undefined,
        credentials: this.#key ? "omit" : "same-origin",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(this.#timeout),
      });
      if (!res.ok)
        throw new PiicassoError(
          {
            401: "Check your API key and permissions",
            429: "Gateway rate limit reached. Try again later.",
            403: "This credential cannot perform that action",
            409: "Already submitted, resolved or stale. Reload the review queue.",
            422: "Invalid policy or input",
            413: "Input too large",
          }[res.status] || "API unavailable",
          res.status,
        );
      return await res.json();
    } catch (e) {
      if (e instanceof PiicassoError) throw e;
      throw new PiicassoError(
        e.name === "TimeoutError"
          ? "Request timed out"
          : "Cannot read API response",
      );
    }
  }
  async session() {
    return this.#request("auth/session");
  }
  async login(username, password) {
    return this.#request("auth/login", { username, password });
  }
  async signup(username, password) {
    return this.#request("auth/signup", { username, password });
  }
  ssoChallenge() {
    return this.#request("auth/sso-challenge", {});
  }
  verify(challenge, code) {
    return this.#request("auth/verify", { challenge, code });
  }
  recover(username, password, recovery, code) {
    return this.#request("auth/recover", {
      username,
      password,
      recovery,
      code,
    });
  }
  replaceAuthenticator(username, password, recovery) {
    return this.#request("auth/replace", { username, password, recovery });
  }
  rotateRecoveryCodes(code) {
    return this.#request("auth/rotate", { code });
  }
  audit(scope = "personal", before) {
    return this.#request("auth/audit", { scope, before });
  }
  async logout() {
    return this.#request("auth/logout", {});
  }
  async createWorkspace(name) {
    return this.#request("auth/create", { name });
  }
  async joinWorkspace(code) {
    return this.#request("auth/join", { code });
  }
  async switchWorkspace(workspace) {
    return this.#request("auth/switch", { workspace });
  }
  async access() {
    return this.#request("auth/access");
  }
  async invite(role) {
    return this.#request("auth/invite", { role });
  }
  async cancelInvites() {
    return this.#request("auth/cancel-invites", {});
  }
  async setMember(uid, role) {
    return this.#request("auth/member", { uid, role });
  }
  async issueKey(name, scope) {
    return this.#request("auth/key", { name, scope });
  }
  async revokeKey(id) {
    return this.#request("auth/revoke", { id });
  }
  async simulate(policy) {
    if (!valid(policy)) throw new PiicassoError("Invalid simulation policy");
    const data = await this.#request("simulations", policy);
    if (
      !valid(data?.policy) ||
      Object.keys(policy).some((k) => data.policy[k] !== policy[k]) ||
      !Array.isArray(data.results) ||
      !data.results.length ||
      !data.results.every(
        (r) =>
          typeof r?.label === "string" &&
          typeof r.reason === "string" &&
          decision(r.decision),
      )
    )
      invalid();
    return data;
  }
  async preview(expected, policy, candidates) {
    if (
      !Number.isSafeInteger(expected) ||
      expected < 1 ||
      !settings(policy) ||
      !Array.isArray(candidates) ||
      !candidates.length ||
      candidates.length > 12 ||
      candidates.some(
        (v) =>
          typeof v !== "string" ||
          !v.length ||
          new TextEncoder().encode(v).length > 4096,
      )
    )
      throw new PiicassoError(
        "Provide a revision, valid rules and 1–12 candidates",
      );
    const data = await this.#request("policy/preview", {
      expected,
      policy,
      candidates,
    });
    if (
      data?.version !== expected ||
      !settings(data.policy) ||
      !["minimum", "common", "organization"].every(
        (k) => data.policy[k] === policy[k],
      ) ||
      !Array.isArray(data.results) ||
      data.results.length !== candidates.length ||
      !data.results.every(
        (r, i) =>
          r?.label === "Candidate " + String(i + 1).padStart(2, "0") &&
          decision(r.live) &&
          decision(r.decision) &&
          typeof r.reason === "string",
      )
    )
      invalid();
    return data;
  }
  async evaluate(password) {
    if (
      typeof password !== "string" ||
      !password.length ||
      new TextEncoder().encode(password).length > 4096
    )
      throw new PiicassoError("Expected 1–4096 UTF-8 bytes");
    const r = await this.#request("policy/evaluate", { password });
    if (
      !Number.isSafeInteger(r?.version) ||
      r.version < 1 ||
      !decision(r.decision) ||
      {
        PASS: "Allow",
        MIN_LENGTH: "Block",
        BLOCKLIST: "Block",
        ORG_CONTEXT: "Review",
      }[r.code] !== r.decision ||
      typeof r.reason !== "string"
    )
      invalid();
    return {
      version: r.version,
      decision: r.decision,
      code: r.code,
      reason: r.reason,
    };
  }
  async policies() {
    const r = await this.#request("policies");
    if (
      !Array.isArray(r?.revisions) ||
      !r.revisions.length ||
      !r.revisions.every(revision) ||
      !Number.isInteger(r.blocklistSize) ||
      !["starter", "custom"].includes(r.source)
    )
      invalid();
    return r;
  }
  async propose(expected, changes, reason) {
    if (!positive(expected) || !config(changes) || !note(reason))
      throw new PiicassoError(
        "Provide a version, valid configuration and reason (3–500 characters)",
      );
    const item = await this.#request("changes", {
      expected,
      config: changes,
      reason,
    });
    if (!change(item) || item.base !== expected || item.status !== "pending")
      invalid();
    return item;
  }
  async changes({ status, before } = {}) {
    const params = new URLSearchParams();
    if (status !== undefined) {
      if (!states.includes(status)) throw new PiicassoError("Invalid status");
      params.set("status", status);
    }
    if (before !== undefined) {
      if (!positive(before)) throw new PiicassoError("Invalid cursor");
      params.set("before", String(before));
    }
    const page = await this.#request(
      "changes" + (params.size ? "?" + params : ""),
    );
    if (
      !Array.isArray(page?.items) ||
      !page.items.every(change) ||
      !positive(page.active) ||
      !Number.isSafeInteger(page.pending) ||
      page.pending < 0 ||
      !(page.next === null || positive(page.next))
    )
      invalid();
    return page;
  }
  async #resolve(id, action, comment, target) {
    if (!positive(id) || !note(comment))
      throw new PiicassoError(
        "Provide a request ID and decision note (3–500 characters)",
      );
    const item = await this.#request("changes/" + id + "/" + action, {
      comment,
    });
    if (!change(item) || item.id !== id || item.status !== target) invalid();
    return item;
  }
  approve(id, comment) {
    return this.#resolve(id, "approve", comment, "approved");
  }
  reject(id, comment) {
    return this.#resolve(id, "reject", comment, "rejected");
  }
  withdraw(id, comment) {
    return this.#resolve(id, "withdraw", comment, "withdrawn");
  }
}
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const note = (s) =>
  typeof s === "string" &&
  [...s.trim()].length >= 3 &&
  [...s].length <= 500 &&
  !/\p{Cc}/u.test(s);
const states = ["pending", "approved", "rejected", "withdrawn", "superseded"];
function change(c) {
  if (
    !positive(c?.id) ||
    !positive(c.base) ||
    !positive(c.created) ||
    !config(c.proposed) ||
    !config(c.before) ||
    !states.includes(c.status) ||
    !note(c.reason) ||
    !/^[a-f0-9]{32}$/.test(c.author)
  )
    return false;
  const r = c.resolution;
  if (c.status === "pending") return r === null;
  return (
    positive(r?.at) &&
    note(r.comment) &&
    (c.status === "superseded"
      ? r.actor === "system"
      : /^[a-f0-9]{32}$/.test(r.actor) &&
        (c.status === "withdrawn"
          ? r.actor === c.author
          : r.actor !== c.author)) &&
    (c.status === "approved" ? r.version === c.base + 1 : r.version === null)
  );
}
