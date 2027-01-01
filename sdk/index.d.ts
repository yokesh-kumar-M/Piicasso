export type Policy = {
  minimum: number;
  common: boolean;
  organization: boolean;
};
export type Decision = "Allow" | "Review" | "Block";
export type Report = {
  policy: Policy;
  results: Array<{ label: string; decision: Decision; reason: string }>;
};
export type PreviewReport = {
  version: number;
  policy: Policy;
  results: Array<{
    label: string;
    live: Decision;
    decision: Decision;
    reason: string;
  }>;
};
export type Config = { policy: Policy; terms: string[] };
export type Revision = { version: number; created: number; config: Config };
export type Policies = {
  revisions: Revision[];
  blocklistSize: number;
  source: "starter" | "custom";
};
export type Verdict = {
  version: number;
  decision: Decision;
  code: "PASS" | "MIN_LENGTH" | "BLOCKLIST" | "ORG_CONTEXT";
  reason: string;
};
export class PiicassoError extends Error {
  constructor(message: string, status?: number);
  status: number;
}
export class Piicasso {
  constructor(options?: {
    baseUrl?: string;
    timeoutMs?: number;
    apiKey?: string;
    workspace?: string;
  });
  session(): Promise<Session>;
  login(username: string, password: string): Promise<Challenge>;
  signup(username: string, password: string): Promise<Challenge>;
  ssoChallenge(): Promise<Challenge>;
  verify(
    challenge: string,
    code: string,
  ): Promise<Session & { recoveryCodes?: string[] }>;
  recover(
    username: string,
    password: string,
    recovery: string,
    code: string,
  ): Promise<{ ok: true }>;
  replaceAuthenticator(
    username: string,
    password: string,
    recovery: string,
  ): Promise<Challenge>;
  rotateRecoveryCodes(code: string): Promise<{ recoveryCodes: string[] }>;
  audit(
    scope?: "workspace" | "personal",
    before?: string,
  ): Promise<{ items: AuditEvent[]; next: string | null }>;
  logout(): Promise<Session>;
  createWorkspace(name: string): Promise<Session>;
  joinWorkspace(code: string): Promise<Session>;
  switchWorkspace(workspace: string): Promise<Session>;
  access(): Promise<Access>;
  invite(role: Assignable): Promise<{ code: string }>;
  cancelInvites(): Promise<{ ok: true }>;
  setMember(uid: string, role: Assignable | "remove"): Promise<{ ok: true }>;
  issueKey(
    name: string,
    scope: "evaluate" | "policy",
  ): Promise<{ token: string; id: string }>;
  revokeKey(id: string): Promise<{ ok: true }>;
  preview(
    expected: number,
    policy: Policy,
    candidates: string[],
  ): Promise<PreviewReport>;
  simulate(policy: Policy): Promise<Report>;
  evaluate(password: string): Promise<Verdict>;
  policies(): Promise<Policies>;
  propose(expected: number, changes: Config, reason: string): Promise<Change>;
  changes(options?: { status?: ChangeStatus; before?: number }): Promise<Queue>;
  approve(id: number, comment: string): Promise<Change>;
  reject(id: number, comment: string): Promise<Change>;
  withdraw(id: number, comment: string): Promise<Change>;
}

export type ChangeStatus =
  "pending" | "approved" | "rejected" | "withdrawn" | "superseded";
export type Change = {
  id: number;
  base: number;
  author: string;
  created: number;
  reason: string;
  before: Config;
  proposed: Config;
  status: ChangeStatus;
  resolution: null | {
    actor: string;
    at: number;
    comment: string;
    version: number | null;
  };
};
export type Queue = {
  items: Change[];
  next: number | null;
  active: number;
  pending: number;
};

export type Assignable = "author" | "reviewer" | "viewer";
export type Role = Assignable | "owner";
export type Workspace = { name: string; role: Role; id: string };
export type Session = {
  registration?: boolean;
  user: null | { id: string; name: string; federated: boolean; mfa?: boolean };
  active: null | Workspace;
  workspaces: Workspace[];
  sso: boolean;
  ssoProvider?: "google" | "oidc";
  local: boolean;
};
export type Access = {
  members: { uid: string; role: Role; name: string }[];
  keys: { id: string; scope: string; name: string; expires: number }[];
  audit: { uid: string; at: number; event: string; detail: string }[];
};

export type Challenge = { challenge: string; secret?: string; qr?: string };
export type AuditEvent = {
  id: string;
  uid: string;
  at: number;
  event: string;
  detail: string;
};
