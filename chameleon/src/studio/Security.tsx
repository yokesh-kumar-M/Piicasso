import { eventLabel, actorLabel } from "./eventLabel";
import { useState, useEffect } from "react";
import type {
  Piicasso,
  Challenge,
  Session,
  AuditEvent,
} from "../../../sdk/index.js";
import { ArrowRight, ShieldCheck, Download } from "lucide-react";

type Mode = "recover" | "replace" | Challenge;

const pin = (
  <label>
    Authenticator code
    <input
      name="code"
      autoComplete="one-time-code"
      inputMode="numeric"
      pattern="[0-9]{6}"
      maxLength={6}
      placeholder="6-digit code"
      required
    />
  </label>
);

function Codes({ list, done }: { list: string[]; done: () => void }) {
  return (
    <div className="safeCodes">
      <p>
        Store these single-use recovery codes in an approved secrets vault,
        separate from your authenticator device. They are displayed once and
        cannot be retrieved later.
      </p>
      <pre>{list.join("\n")}</pre>
      <button className="btn primary" onClick={done}>
        I’ve saved my codes <ArrowRight />
      </button>
    </div>
  );
}

export function ChallengeForm({
  client,
  mode,
  set,
  update,
}: {
  client: Piicasso;
  mode: Mode;
  set: (m?: Mode) => void;
  update: (s: Session) => void;
}) {
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [done, save] = useState<Session & { recoveryCodes?: string[] }>(),
    [reset, success] = useState(false);
  const c = typeof mode === "object" ? mode : null;
  const replace = mode === "replace";
  if (done?.recoveryCodes)
    return (
      <>
        <small>Account security</small>
        <h1>Save your recovery codes</h1>
        <Codes
          list={done.recoveryCodes}
          done={() => {
            const { recoveryCodes, ...s } = done;
            set();
            update(s);
          }}
        />
      </>
    );
  if (reset)
    return (
      <>
        <small>Recovery complete</small>
        <h1>Password updated</h1>
        <p>
          Active sessions, personal API credentials, and pending invitations for
          workspaces you own have been revoked. Sign in with your new password
          and the next verification code.
        </p>
        <button className="btn primary" onClick={() => set()}>
          Back to sign in
        </button>
      </>
    );
  return (
    <>
      <small>Account security</small>
      <h1>
        {c
          ? c.secret
            ? "Set up your authenticator"
            : "Verify your identity"
          : replace
            ? "Replace authenticator"
            : "Reset password"}
      </h1>
      <p>
        {c
          ? c.secret
            ? "Scan this QR code in your authenticator application, then submit the generated 6-digit code."
            : "Enter the current 6-digit code from your authenticator application. This challenge expires in 5 minutes."
          : replace
            ? "Authenticate with your current password and an unused recovery code to enroll a replacement device."
            : "Provide your current verification code and an unused recovery code to set a new password."}
      </p>
      {c?.secret && (
        <div className="pair">
          <img
            width="188"
            height="188"
            alt="Authenticator enrollment QR code"
            src={c.qr}
          />
          <details>
            <summary>Enter setup key manually</summary>
            <code>{c.secret}</code>
          </details>
        </div>
      )}
      <form
        key={c?.challenge || String(mode)}
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget),
            v = (k: string) => String(data.get(k) || "");
          wait(true);
          fail("");
          try {
            if (c) {
              const result = await client.verify(c.challenge, v("code"));
              if (result.recoveryCodes) save(result);
              else {
                set();
                update(result);
              }
            } else if (replace) {
              set(
                await client.replaceAuthenticator(
                  v("user"),
                  v("password"),
                  v("recovery").trim(),
                ),
              );
            } else {
              await client.recover(
                v("user"),
                v("password"),
                v("recovery").trim(),
                v("code"),
              );
              success(true);
            }
          } catch (e) {
            fail(
              (e as { status?: number }).status === 429
                ? "Verification attempt limit reached. Restart sign-in later."
                : c
                  ? "Verification failed. Enter a fresh 6-digit code or restart sign-in if the challenge expired."
                  : "Recovery verification failed. Verify your credentials and supply an unused recovery code.",
            );
          } finally {
            wait(false);
          }
        }}
      >
        {!c && (
          <>
            <label>
              Username
              <input
                name="user"
                required
                autoComplete="username"
                placeholder="e.g., j.doe"
              />
            </label>
            <label>
              {replace ? "Current password" : "New password"}
              <input
                name="password"
                type="password"
                autoComplete={replace ? "current-password" : "new-password"}
                minLength={replace ? 1 : 15}
                maxLength={512}
                required
                placeholder={
                  replace ? "Enter current password" : "Minimum 15 characters"
                }
              />
            </label>
            <label>
              Recovery code
              <input
                type="password"
                autoComplete="off"
                name="recovery"
                required
                placeholder="Unused single-use recovery code"
              />
            </label>
          </>
        )}
        {!replace && pin}
        {!c && (
          <small className="securityNote">
            Completing recovery revokes active sessions, personal API
            credentials, and pending invitations for owned workspaces.
          </small>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className="btn primary">
          {busy
            ? "Verifying…"
            : c
              ? "Verify code"
              : replace
                ? "Begin device replacement"
                : "Reset password"}
          <ShieldCheck size={17} />
        </button>
      </form>
      <p className="joinPrompt">
        {!c && (
          <button
            disabled={busy}
            onClick={() => {
              fail("");
              set(replace ? "recover" : "replace");
            }}
          >
            {replace ? "Reset password" : "Replace authenticator"}
          </button>
        )}{" "}
        <button disabled={busy} onClick={() => set()}>
          Back to sign in
        </button>
      </p>
    </>
  );
}

export function Audit({
  client,
  owner,
  local,
  area,
  members,
  me,
}: {
  members?: { uid: string; name: string }[];
  me: string;
  client: Piicasso;
  owner: boolean;
  local: boolean;
  area: string;
}) {
  const [scope, choose] = useState<"workspace" | "personal">(
      owner ? "workspace" : "personal",
    ),
    [events, show] = useState<AuditEvent[]>([]),
    [cursor, page] = useState<string[]>([]),
    [next, more] = useState<string | null>(null),
    [error, fail] = useState(""),
    [list, store] = useState<string[]>(),
    [busy, wait] = useState(false),
    [nonce, refresh] = useState(0);
  const [query, search] = useState("");
  const [loading, load] = useState(true);
  const [codeError, codeFail] = useState("");
  const directory = new Map(members?.map((m) => [m.uid, m.name] as const));
  const actor = (uid: string) => actorLabel(uid, directory, me);
  const detail = (r: AuditEvent) =>
    r.event.startsWith("member ") && r.detail ? actor(r.detail) : r.detail;
  const filtered = events.filter((r) =>
    [
      eventLabel(r.event),
      r.uid,
      r.detail,
      detail(r),
      actor(r.uid),
      directory.get(r.uid),
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  useEffect(() => {
    if (area !== "audit") return;
    let current = true;
    load(true);
    show([]);
    more(null);
    fail("");
    client
      .audit(scope, cursor.at(-1))
      .then((r) => {
        if (current) {
          show(r.items);
          more(r.next);
          load(false);
        }
      })
      .catch(() => {
        if (current) {
          fail("Couldn’t load the audit log. Refresh to retry.");
          load(false);
        }
      });
    return () => {
      current = false;
    };
  }, [scope, client, cursor, nonce, area]);
  return (
    <>
      {local && (
        <section id="Recovery-codes" hidden={area !== "recovery"} tabIndex={-1}>
          <h2>Recovery codes</h2>
          {codeError && <p role="alert">{codeError}</p>}
          {list ? (
            <Codes list={list} done={() => store(undefined)} />
          ) : (
            <>
              <p>
                Rotate your recovery kit to generate eight new single-use codes
                and immediately invalidate all previously issued codes.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  wait(true);
                  codeFail("");
                  try {
                    store(
                      (
                        await client.rotateRecoveryCodes(
                          String(new FormData(form).get("code")),
                        )
                      ).recoveryCodes,
                    );
                    refresh((x) => x + 1);
                  } catch {
                    codeFail(
                      "Verification failed. Enter a fresh 6-digit code and retry.",
                    );
                  } finally {
                    wait(false);
                    form.reset();
                  }
                }}
              >
                {pin}
                <button className="btn" disabled={busy}>
                  Replace recovery codes
                </button>
              </form>
            </>
          )}
        </section>
      )}
      <section id="Audit-log" hidden={area !== "audit"} tabIndex={-1}>
        <div className="line">
          <h2>Audit log</h2>
          <input
            className="member-search"
            aria-label="Search this page of events"
            type="search"
            placeholder="Search this page"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div className="auditControls">
          {owner && (
            <select
              aria-label="Audit log scope"
              value={scope}
              onChange={(e) => {
                search("");
                choose(e.target.value as typeof scope);
                page([]);
              }}
            >
              <option value="workspace">Workspace activity</option>
              <option value="personal">My sign-ins and security</option>
            </select>
          )}
          <button className="btn" onClick={() => page([])}>
            Refresh
          </button>
          <button
            className="btn"
            disabled={!events.length}
            onClick={() => {
              const a = document.createElement("a");
              a.href = URL.createObjectURL(
                new Blob([JSON.stringify(events, null, 2)], {
                  type: "application/json",
                }),
              );
              a.download = "piicasso-audit-" + scope + ".json";
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }}
          >
            <Download size={14} /> Export page as JSON
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {loading && <p role="status">Loading events…</p>}
        {!loading && !!events.length && !filtered.length && (
          <p role="status">No matches on this page.</p>
        )}
        {!loading && !error && !events.length && (
          <p>No audit events recorded for this scope.</p>
        )}
        {filtered.map((r) => (
          <div className="line auditRow" key={r.id}>
            <span>
              <strong>{eventLabel(r.event)}</strong>
              {r.detail && <span title={r.detail}> — {detail(r)}</span>}
            </span>
            <small title={r.uid}>
              {actor(r.uid)} · {new Date(r.at).toLocaleString()}
            </small>
          </div>
        ))}
        <div className="auditControls">
          {cursor.length > 0 && (
            <button className="btn" onClick={() => page(cursor.slice(0, -1))}>
              Newer events
            </button>
          )}
          {next && (
            <button className="btn" onClick={() => page([...cursor, next])}>
              Older events
            </button>
          )}
        </div>
      </section>
    </>
  );
}
