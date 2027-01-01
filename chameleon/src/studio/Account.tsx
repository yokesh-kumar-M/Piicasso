import { Context, useAccount } from "./AccountContext";
import { ChallengeForm, Audit } from "./Security";
import type { Challenge } from "../../../sdk/index.js";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  ArrowRight,
  ArrowLeft,
  Building2,
  Users,
  Settings2,
  ShieldCheck,
  ScrollText,
  KeyRound,
  Eye,
  EyeOff,
  LogOut,
  Plus,
  Copy,
  Check,
} from "lucide-react";
import {
  Piicasso,
  PiicassoError,
  type Session,
  type Access,
  type Assignable,
} from "../../../sdk/index.js";
import "@fontsource-variable/manrope";
import "@fontsource-variable/ibm-plex-sans";
import "./tokens.css";
import "./account.css";

import { EASE_VAULT } from "./Motion";

// Only the initial, read-only session lookup may need to wait for a cold start.
const initial = new Piicasso({ baseUrl: location.origin, timeoutMs: 90000 });
const guest = new Piicasso({ baseUrl: location.origin, timeoutMs: 12000 });
const roleLabels: Record<string, string> = {
  owner: "Owner",
  author: "Policy author",
  reviewer: "Reviewer",
  viewer: "Viewer",
};
const scopeLabels: Record<string, string> = {
  policy: "Governance",
  evaluate: "Evaluation only",
};

const message = (e: unknown) =>
  e instanceof PiicassoError
    ? (
        {
          401: "Authentication failed or your session expired. Verify your credentials and try again.",
          403: "Access denied. Confirm your active workspace and assigned role.",
          404: "Invitation code is expired or no longer valid.",
          409: "An account or workspace membership with these details already exists.",
          422: "Verify the format and length of your entries and retry.",
          429: "Too many attempts. Please wait before trying again.",
        } as Record<number, string>
      )[e.status] || e.message
    : "Authentication service is unavailable. Please retry.";

export function AccountGate({ children }: { children: ReactNode }) {
  const [challenge, setChallenge] = useState<
    Challenge | "recover" | "replace"
  >();
  const updateChallenge = (next?: Challenge | "recover" | "replace") => {
    setChallenge(next);
    if (!next && location.search === "?sso=mfa")
      history.replaceState(null, "", "/console.html");
  };
  const [slow, setSlow] = useState(false);
  const [session, update] = useState<Session>(),
    [busy, wait] = useState(false),
    [signup, register] = useState(location.search === "?mode=create"),
    [join, setJoin] = useState(false),
    [visible, reveal] = useState(false);
  const [error, fail] = useState(
    location.search === "?sso=failed"
      ? "Enterprise single sign-on could not be completed. Please try again."
      : "",
  );
  const client = useMemo(
    () =>
      new Piicasso({
        baseUrl: location.origin,
        workspace: session?.active?.id,
      }),
    [session?.active?.id],
  );
  async function leave() {
    try {
      update(await guest.logout());
      location.replace("/console.html");
    } catch (e) {
      alert(message(e));
    }
  }
  useEffect(() => {
    if (location.search !== "?sso=mfa") return;
    let current = true;
    guest
      .ssoChallenge()
      .then((c) => {
        if (current) setChallenge(c);
      })
      .catch(() => {
        if (current) {
          fail(
            "Your sign-in verification expired or was unavailable. Please sign in again.",
          );
          history.replaceState(null, "", "/console.html");
        }
      });
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => setSlow(true), 5000);
    initial
      .session()
      .then((s) => {
        if (!current) return;
        if (!s.registration) register(false);
        update(s);
      })
      .catch((e) => {
        if (current) fail(message(e));
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (!session?.user) return;
    const check = async () => {
      try {
        const next = await guest.session();
        if (
          next.active?.id !== session.active?.id ||
          next.active?.role !== session.active?.role ||
          next.user?.id !== session.user?.id
        )
          update(next);
      } catch {
        update(undefined);
        fail("Session check failed. Reload to reconnect.");
      }
    };
    window.addEventListener("focus", check);
    const timer = setInterval(check, 60000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [session]);
  if (session?.user && session.active)
    return (
      <Context.Provider
        key={session.user.id + session.active.id + session.active.role}
        value={{
          user: session.user,
          active: session.active,
          workspaces: session.workspaces,
          client,
          update,
          leave,
        }}
      >
        {children}
      </Context.Provider>
    );
  const setup = !!session?.user;
  const viewKey = challenge
    ? typeof challenge === "object"
      ? challenge.challenge
      : challenge
    : !session
      ? "loading"
      : setup
        ? `setup-${join}`
        : `auth-${signup}`;

  return (
    <MotionConfig reducedMotion="user">
      <div className="portal">
        <div className="building">
          <div className="building-stage">
            <img className="detail-shot" src="/media/detail.webp" alt="" />
            <div className="building-scrim" aria-hidden="true" />
          </div>

          <a href="/" className="accountBrand">
            <img
              className="signature"
              src="/piicasso.svg"
              alt="PIICASSO"
              width="156"
              height="32"
            />
          </a>

          <div className="building-copy">
            <h2>
              Policy <em>Studio</em>
            </h2>
            <p>
              Test password rules, review changes and manage access across your
              workspace.
            </p>
          </div>
        </div>
        <div className="authPage">
          <div className="authTop">
            <a href="/">
              <ArrowLeft />
              Back to PIICASSO
            </a>
            {setup && (
              <button onClick={leave}>
                <LogOut />
                Sign out
              </button>
            )}
          </div>

          <div className="authBox">
            <motion.div
              key={viewKey}
              initial={{ opacity: 1, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: EASE_VAULT }}
            >
              {challenge ? (
                <ChallengeForm
                  client={guest}
                  mode={challenge}
                  set={updateChallenge}
                  update={update}
                />
              ) : !session ? (
                <div className="authConnecting">
                  {!error && (
                    <>
                      <span className="pulse-dot" />
                      <p role="status">
                        {slow
                          ? "Waiting for the gateway. Startup can take about a minute."
                          : "Connecting to Policy Studio…"}
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <small>
                    {setup
                      ? "Step 2  /  Workspace"
                      : signup
                        ? "Step 1  /  Account"
                        : "Policy Studio"}
                  </small>
                  <h1>
                    {setup
                      ? "Choose a workspace"
                      : session.local && signup
                        ? "Create account"
                        : "Sign in"}
                  </h1>
                  <p>
                    {setup
                      ? "Open a workspace, create one or join with an invitation code."
                      : signup
                        ? "Choose a username and password. You’ll join or create a workspace next."
                        : "Use your workspace credentials to continue."}
                  </p>
                  {session.sso && !setup && (
                    <>
                      <a className="btn sso" href="/v1/auth/sso">
                        {session.ssoProvider === "google" ? (
                          <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                          >
                            <path
                              fill="#4285F4"
                              d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.57-5.17 3.57-8.81Z"
                            />
                            <path
                              fill="#34A853"
                              d="M12 24c3.24 0 5.95-1.07 7.93-2.92l-3.88-3c-1.07.72-2.45 1.15-4.05 1.15-3.11 0-5.75-2.1-6.69-4.93H1.3v3.09A12 12 0 0 0 12 24Z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M5.31 14.3a7.2 7.2 0 0 1 0-4.6V6.61H1.3a12 12 0 0 0 0 10.78l4.01-3.09Z"
                            />
                            <path
                              fill="#EA4335"
                              d="M12 4.77c1.76 0 3.34.6 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.3 6.61l4.01 3.09c.94-2.83 3.58-4.93 6.69-4.93Z"
                            />
                          </svg>
                        ) : (
                          <Building2 />
                        )}
                        {session.ssoProvider === "google"
                          ? "Continue with Google"
                          : "Continue with single sign-on"}
                      </a>
                      {session.local && (
                        <div className="separator">
                          or sign in with credentials
                        </div>
                      )}
                    </>
                  )}
                  {setup &&
                    session.workspaces.map((w) => (
                      <button
                        key={w.id}
                        className="btn workspacePick"
                        disabled={busy}
                        onClick={async () => {
                          try {
                            update(await guest.switchWorkspace(w.id));
                          } catch (e) {
                            fail(message(e));
                          }
                        }}
                      >
                        <span>Open {w.name}</span>
                        <ArrowRight />
                      </button>
                    ))}
                  {setup && (
                    <div className="joinTabs">
                      {["Create workspace", "Use invitation"].map((s, i) => (
                        <button
                          key={s}
                          aria-pressed={join === !!i}
                          onClick={() => {
                            setJoin(!!i);
                            fail("");
                          }}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                  {(setup || session.local) && (
                    <form
                      key={String(setup) + signup + join}
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const form = new FormData(e.currentTarget);
                        const val = (k: string) => String(form.get(k) || "");
                        wait(true);
                        fail("");
                        try {
                          const s = setup
                            ? join
                              ? await guest.joinWorkspace(val("entry").trim())
                              : await guest.createWorkspace(val("entry"))
                            : await guest[signup ? "signup" : "login"](
                                val("user").trim(),
                                val("password"),
                              );
                          if ("challenge" in s) setChallenge(s);
                          else update(s);
                          reveal(false);
                        } catch (e) {
                          fail(message(e));
                        } finally {
                          wait(false);
                        }
                      }}
                    >
                      {setup ? (
                        <label>
                          {join ? "Invitation code" : "Workspace name"}
                          <input
                            name="entry"
                            required
                            minLength={2}
                            maxLength={64}
                            placeholder={
                              join
                                ? "Paste single-use invitation code"
                                : "e.g., Acme Financial Group"
                            }
                            autoComplete="off"
                          />
                        </label>
                      ) : (
                        <>
                          <label>
                            Username
                            <input
                              name="user"
                              autoComplete="username"
                              pattern="[a-zA-Z0-9_.\-]{3,48}"
                              required
                              placeholder="e.g., j.doe"
                            />
                            {signup && (
                              <span>
                                3–48 letters, numbers, periods, underscores, or
                                hyphens
                              </span>
                            )}
                          </label>
                          <label>
                            Password
                            <div className="passwordWrap">
                              <input
                                name="password"
                                type={visible ? "text" : "password"}
                                autoComplete={
                                  signup ? "new-password" : "current-password"
                                }
                                minLength={signup ? 15 : 1}
                                maxLength={512}
                                required
                                placeholder={
                                  signup
                                    ? "Minimum 15 characters"
                                    : "Enter your password"
                                }
                              />
                              <button
                                type="button"
                                aria-label={
                                  visible ? "Hide password" : "Show password"
                                }
                                onClick={() => reveal(!visible)}
                              >
                                {visible ? <EyeOff /> : <Eye />}
                              </button>
                            </div>
                          </label>
                        </>
                      )}
                      <button className="btn primary" disabled={busy}>
                        {busy
                          ? "Authenticating…"
                          : setup
                            ? join
                              ? "Use invitation"
                              : "Create workspace"
                            : "Continue"}
                        <ArrowRight />
                      </button>
                    </form>
                  )}
                  {!setup && !signup && session.local && (
                    <p className="joinPrompt">
                      <button
                        onClick={() => {
                          fail("");
                          setChallenge("recover");
                        }}
                      >
                        Recover account
                      </button>
                    </p>
                  )}
                  {!setup && session.registration && (
                    <p className="joinPrompt">
                      {signup ? "Already provisioned?" : "Need an account?"}{" "}
                      <button
                        onClick={() => {
                          register(!signup);
                          fail("");
                          reveal(false);
                        }}
                      >
                        {signup ? "Sign in" : "Create account"}
                      </button>
                    </p>
                  )}
                </>
              )}
              {error && (
                <p role="alert" className="portal-alert">
                  {error}{" "}
                  {!session && (
                    <button onClick={() => location.reload()}>Retry</button>
                  )}
                </p>
              )}
            </motion.div>
          </div>

          <div className="authFoot">
            <KeyRound />
            <span>
              {session?.sso
                ? session.ssoProvider === "google"
                  ? "Google sign-in + MFA"
                  : "Enterprise single sign-on available"
                : "Multi-factor authentication"}
            </span>
            <a href="/openapi.yaml">API reference</a>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}

const roles: Assignable[] = ["author", "reviewer", "viewer"];
const sections = [
  ["overview", "General", Settings2],
  ["members", "Members", Users],
  ["keys", "API keys", KeyRound],
  ["recovery", "Recovery codes", ShieldCheck],
  ["audit", "Audit log", ScrollText],
] as const;
export function Manage() {
  const { user, active, client, workspaces, update, leave } = useAccount();
  const [data, show] = useState<Access>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [scope, change] = useState<"evaluate" | "policy">("policy"),
    [role, assign] = useState<Assignable>("viewer"),
    [secret, set] = useState(""),
    [copied, copy] = useState(false);
  const owner = active.role === "owner";
  const readTab = () => location.hash.split("/")[1] || "overview";
  const [area, jump] = useState(readTab);
  const [memberQuery, searchMembers] = useState("");
  useEffect(() => {
    const updateTab = () => jump(readTab());
    window.addEventListener("hashchange", updateTab);
    return () => window.removeEventListener("hashchange", updateTab);
  }, []);
  const tabs = sections.filter(
    ([id]) => id !== "recovery" || !user.federated || Boolean(user.mfa),
  );
  const selected = tabs.some(([id]) => id === area) ? area : "overview";
  const members = data?.members.filter((m) =>
    (m.name + " " + m.role)
      .toLowerCase()
      .includes(memberQuery.trim().toLowerCase()),
  );

  async function task(fn: () => Promise<unknown>, refreshAccess = true) {
    wait(true);
    fail("");
    try {
      await fn();
      // Session transitions unmount this workspace. Never refetch with its old client.
      if (refreshAccess) show(await client.access());
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void task(async () => {});
  }, [client]);
  function entry(
    labelText: string,
    actionTitle: string,
    placeholder: string,
    action: (s: string) => Promise<unknown>,
    refreshAccess = true,
  ) {
    return (
      <div className="manageField">
        <span className="fieldEyebrow">{labelText}</span>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const input = e.currentTarget.elements.namedItem(
              "entry",
            ) as HTMLInputElement;
            const value = input.value.trim();
            input.value = "";
            void task(() => action(value), refreshAccess);
          }}
        >
          <input
            name="entry"
            aria-label={labelText}
            required
            minLength={2}
            maxLength={64}
            placeholder={placeholder}
            autoComplete="off"
          />
          <button disabled={busy} className="btn">
            <Plus />
            {actionTitle}
          </button>
        </form>
      </div>
    );
  }
  async function switchTo(s: Promise<Session>) {
    const next = await s;
    update(next);
    set("");
    location.replace("/console.html#overview");
  }
  function display(text: string) {
    copy(false);
    set(text);
  }
  return (
    <div className="manage">
      <nav className="jump" aria-label="Workspace settings">
        {tabs.map(([id, label, Icon]) => (
          <a
            href={"#workspace/" + id}
            key={id}
            aria-current={selected === id ? "page" : undefined}
          >
            <Icon />
            {label}
            {data && id === "members" && <small>{data.members.length}</small>}
            {data && id === "keys" && <small>{data.keys.length}</small>}
          </a>
        ))}
      </nav>
      <div className="workspace-content">
        {error && <p role="alert">{error}</p>}
        <section id="Overview" hidden={selected !== "overview"} tabIndex={-1}>
          <div className="line">
            <h2>
              {user.name} ·{" "}
              <span className="roleTag">
                {roleLabels[active.role] ?? active.role}
              </span>
            </h2>
            <button className="btn" onClick={() => task(leave, false)}>
              <LogOut />
              Sign out
            </button>
          </div>
          <div className="manageField">
            <label className="fieldEyebrow" htmlFor="active-workspace">
              Active workspace
            </label>
            <select
              id="active-workspace"
              aria-label="Active workspace"
              value={active.id}
              disabled={busy}
              onChange={(e) => {
                const id = e.target.value;
                void task(() => switchTo(client.switchWorkspace(id)), false);
              }}
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} · {w.id.slice(0, 6)}
                </option>
              ))}
            </select>
          </div>
          {entry(
            "Create a workspace",
            "Create workspace",
            "e.g., Core Platform Security",
            (s) => switchTo(client.createWorkspace(s)),
            false,
          )}
          {entry(
            "Join a workspace",
            "Use invitation",
            "Paste single-use invitation code",
            (s) => switchTo(client.joinWorkspace(s)),
            false,
          )}
        </section>
        <AnimatePresence>
          {secret && (
            <motion.section
              role="status"
              className="issued"
              ref={(node) => {
                if (node) node.scrollIntoView({ block: "nearest" });
              }}
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25, ease: EASE_VAULT }}
            >
              <h2>Save this credential</h2>
              <p>
                This value is shown once and cannot be retrieved again. Save it
                in your secrets manager before dismissing.
              </p>
              <code>{secret}</code>
              <div className="line">
                <button
                  className="btn primary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(secret);
                      copy(true);
                    } catch {
                      fail("Select the credential value manually to copy it.");
                    }
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? "Copied" : "Copy value"}
                </button>
                <button className="btn" onClick={() => set("")}>
                  Dismiss
                </button>
              </div>
            </motion.section>
          )}
        </AnimatePresence>
        <section id="Members" hidden={selected !== "members"} tabIndex={-1}>
          <div className="line">
            <h2>Members and roles</h2>
            <input
              className="member-search"
              type="search"
              placeholder="Find a member or role"
              aria-label="Find a member or role"
              value={memberQuery}
              onChange={(e) => searchMembers(e.target.value)}
            />
          </div>
          {owner && (
            <>
              <p>
                Invitation codes are single-use and expire after 24 hours.
                Deliver each code through a trusted channel.
              </p>
              <div className="line inviteBar">
                <div className="inlineField">
                  <label className="fieldEyebrow" htmlFor="invite-role">
                    Assigned role
                  </label>
                  <select
                    id="invite-role"
                    aria-label="Assigned role for invitation"
                    value={role}
                    onChange={(e) => assign(e.target.value as Assignable)}
                  >
                    {roles.map((r) => (
                      <option key={r} value={r}>
                        {roleLabels[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() =>
                    task(async () => display((await client.invite(role)).code))
                  }
                >
                  Create invitation code
                </button>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Revoke all outstanding pending workspace invitations?",
                      )
                    )
                      void task(async () => {
                        await client.cancelInvites();
                        set("");
                      });
                  }}
                >
                  Revoke pending invitations
                </button>
              </div>
            </>
          )}
          {members?.length === 0 && (
            <p role="status">
              {memberQuery ? "No matching members." : "No members to show."}
            </p>
          )}
          {members?.map((m) => (
            <div className="line member" key={m.uid}>
              <div>
                <strong>{m.name}</strong> <small>ID {m.uid.slice(0, 8)}</small>
              </div>
              {owner && m.role !== "owner" ? (
                <select
                  disabled={busy}
                  aria-label={"Assigned role for " + m.name}
                  value={m.role}
                  onChange={(e) => {
                    const value = e.target.value as Assignable | "remove";
                    if (
                      confirm(
                        "Update role for " +
                          m.name +
                          " to " +
                          (roleLabels[value] ?? "Remove member") +
                          " and revoke their workspace credentials?",
                      )
                    )
                      void task(() => client.setMember(m.uid, value));
                  }}
                >
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {roleLabels[r]}
                    </option>
                  ))}
                  <option value="remove">Remove member</option>
                </select>
              ) : (
                <span className="roleTag">{roleLabels[m.role] ?? m.role}</span>
              )}
            </div>
          ))}
        </section>
        <section id="API-keys" hidden={selected !== "keys"} tabIndex={-1}>
          <h2>Personal API keys</h2>
          <p>
            Credentials expire after 30 days. Governance keys inherit your
            workspace role. Evaluation only keys are restricted to password
            candidate checks.
          </p>
          <div className="manageField">
            <label className="fieldEyebrow" htmlFor="key-scope">
              Key permissions
            </label>
            <select
              id="key-scope"
              aria-label="Credential scope"
              value={scope}
              onChange={(e) => change(e.target.value as typeof scope)}
            >
              <option value="policy">Governance</option>
              {["owner", "author"].includes(active.role) && (
                <option value="evaluate">Evaluation only</option>
              )}
            </select>
          </div>
          {entry(
            "Key name",
            "Create API key",
            "e.g., auth-service-prod",
            async (name) => display((await client.issueKey(name, scope)).token),
          )}
          {data?.keys.map((k) => (
            <div key={k.id} className="line">
              <span>
                <strong>{k.name}</strong> ·{" "}
                <small>{scopeLabels[k.scope] ?? k.scope}</small> ·{" "}
                <small>
                  Expires {new Date(k.expires).toLocaleDateString()}
                </small>
              </span>
              <button
                className="btn dangerGhost"
                disabled={busy}
                onClick={() => {
                  if (confirm("Revoke this API credential immediately?"))
                    void task(async () => {
                      await client.revokeKey(k.id);
                      set("");
                    });
                }}
              >
                Revoke key
              </button>
            </div>
          ))}
          {data && !data.keys.length && (
            <p>No active API credentials issued in this workspace.</p>
          )}
        </section>
        <Audit
          client={client}
          owner={owner}
          local={!user.federated || Boolean(user.mfa)}
          area={selected}
          members={data?.members}
          me={user.id}
        />
      </div>
    </div>
  );
}
