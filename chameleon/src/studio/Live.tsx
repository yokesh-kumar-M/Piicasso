import { termCount } from "./eventLabel";
import { useAccount } from "./AccountContext";
import { useState, useEffect, useRef } from "react";
import {
  Check,
  RotateCcw,
  ShieldCheck,
  ArrowRight,
  RefreshCw,
} from "lucide-react";
import {
  PiicassoError,
  type Policies,
  type Config,
  type Verdict,
} from "../../../sdk/index.js";

const roleLabels: Record<string, string> = {
  owner: "Owner",
  author: "Policy author",
  reviewer: "Reviewer",
  viewer: "Viewer",
};

export type PolicyDraft = {
  version: number;
  config: Config;
  terms: string;
  reason: string;
};
export default function Live({
  reviews,
  memory,
}: {
  reviews: () => void;
  memory?: { current: PolicyDraft | null };
}) {
  const { client, active: workspace } = useAccount();

  const [reason, justify] = useState("");
  const [data, setData] = useState<Policies>(),
    [draft, setDraft] = useState<Config>(),
    [terms, setTerms] = useState("");
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [notice, note] = useState(""),
    [result, show] = useState<Verdict>();
  const field = useRef<HTMLInputElement>(null);
  const [sampleLength, measure] = useState(0);
  const active = data?.revisions[0];
  function edit(c: Config) {
    setDraft(c);
    justify("");
    setTerms(c.terms.join(", "));
    note("");
  }
  async function perform(fn: () => Promise<void>) {
    wait(true);
    fail("");
    note("");
    try {
      await fn();
    } catch (e) {
      fail(
        e instanceof PiicassoError
          ? e.message
          : "Policy service unavailable. Please retry.",
      );
    } finally {
      wait(false);
    }
  }
  const unsaved = !!(
    active &&
    draft &&
    (draft.policy.minimum !== active.config.policy.minimum ||
      draft.policy.common !== active.config.policy.common ||
      draft.policy.organization !== active.config.policy.organization ||
      terms !== active.config.terms.join(", ") ||
      reason)
  );
  useEffect(() => {
    if (!active || !draft || !memory) return;
    memory.current = unsaved
      ? { version: active.version, config: draft, terms, reason }
      : null;
  }, [memory, active, draft, terms, reason, unsaved]);
  async function load(restore = false) {
    const state = await client.policies();
    if (field.current) field.current.value = "";
    measure(0);
    setData(state);
    const revision = state.revisions[0];
    const saved = restore && memory?.current;
    if (saved && saved.version === revision.version) {
      setDraft(saved.config);
      setTerms(saved.terms);
      justify(saved.reason);
    } else {
      edit(revision.config);
      if (saved)
        note(
          "The live policy changed while you were away. The earlier draft was not applied to this version.",
        );
    }
    show(undefined);
  }
  useEffect(() => {
    void perform(() => load(true));
  }, []);
  const reload = (
    <button
      className="btn"
      disabled={busy}
      onClick={() => {
        if (
          !unsaved ||
          confirm("Discard your draft and refresh the live policy?")
        )
          void perform(() => load());
      }}
    >
      <RefreshCw />
      Refresh
    </button>
  );
  if (!draft || !active || !data)
    return (
      <section className="line">
        {error || "Loading active policy revision…"}
        {reload}
      </section>
    );
  const p = draft.policy;
  const next = {
    policy: p,
    terms: terms
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  };

  const before = active.config;
  const differences = [
    ["Minimum length", String(before.policy.minimum), String(p.minimum || "—")],
    ["Blocklist", before.policy.common ? "On" : "Off", p.common ? "On" : "Off"],
    [
      "Term screening",
      before.policy.organization ? "On" : "Off",
      p.organization ? "On" : "Off",
    ],
    [
      "Organization terms",
      before.terms.join(", ") || "None",
      next.terms.join(", ") || "None",
    ],
  ].filter(([, from, to]) => from !== to);
  const dirty = differences.length > 0;
  const invalidTerm = next.terms.some(
    (term) => Array.from(term).length < 2 || Array.from(term).length > 64,
  );
  const problem =
    !Number.isInteger(p.minimum) || p.minimum < 8 || p.minimum > 128
      ? "Enter a whole number between 8 and 128."
      : invalidTerm
        ? "Use 2 to 64 characters per term."
        : p.organization && !next.terms.length
          ? "Add an organization term or turn off screening."
          : dirty && reason.trim().length < 3
            ? "Enter a reason of at least 3 characters."
            : "";
  const canAuthor = ["author", "owner"].includes(workspace.role);

  return (
    <div className="live">
      {error && <p role="alert">{error}</p>}
      <section className="policy-snapshot" aria-label="Active rules">
        <div className="version-seal">
          <svg aria-hidden="true" viewBox="-50 -50 100 100">
            {Array.from({ length: 60 }, (_, i) => (
              <path
                d={i % 5 ? "M0 -40V-45" : "M0 -36V-47"}
                key={i}
                stroke="currentColor"
                strokeWidth={i % 5 ? 1 : 2}
                transform={"rotate(" + i * 6 + ")"}
              />
            ))}
          </svg>
          <strong>v{active.version}</strong>
        </div>
        <div>
          <small>Live minimum</small>
          <strong>{before.policy.minimum} characters</strong>
        </div>
        <div>
          <small>Blocklist</small>
          <strong>
            {before.policy.common
              ? data.blocklistSize.toLocaleString() + " entries"
              : "Off"}
          </strong>
        </div>
        <div>
          <small>Term screening</small>
          <strong>
            {before.policy.organization
              ? termCount(before.terms.length)
              : "Off"}
          </strong>
        </div>
        <button className="btn" onClick={reviews}>
          View approvals <ArrowRight />
        </button>
      </section>
      <div className="panels">
        <section className="editor">
          <div className="line">
            <h2>
              Policy rules{" "}
              {dirty && <small className="draft-label">Draft</small>}
            </h2>
            {reload}
          </div>
          {!canAuthor && (
            <p>Your workspace role has read-only access to these rules.</p>
          )}
          <fieldset disabled={busy || !canAuthor}>
            <label className="line">
              Minimum password length
              <input
                className="entry"
                type="number"
                min={8}
                max={128}
                value={p.minimum || ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    policy: { ...p, minimum: Number(e.target.value) },
                  })
                }
              />
            </label>
            <input
              type="range"
              min={8}
              max={128}
              aria-label="Adjust minimum length"
              value={Math.max(8, Math.min(128, p.minimum))}
              style={{
                background:
                  "linear-gradient(to right,var(--accent) " +
                  Math.max(0, ((p.minimum - 8) / 120) * 100) +
                  "%,#ffffff20 0)",
              }}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  policy: { ...p, minimum: Number(e.target.value) },
                })
              }
            />
            <div className="scale">
              <span>8</span>
              <span>32</span>
              <span>56</span>
              <span>80</span>
              <span>104</span>
              <span>128</span>
            </div>
            {(["common", "organization"] as const).map((k) => (
              <label className="rule" key={k}>
                <input
                  type="checkbox"
                  role="switch"
                  checked={p[k]}
                  onChange={() =>
                    setDraft({ ...draft, policy: { ...p, [k]: !p[k] } })
                  }
                />
                {k === "common"
                  ? "Common password blocklist"
                  : "Organization term screening"}
                <span>
                  {k === "common"
                    ? `${data.blocklistSize.toLocaleString()} indexed entries · ${data.source === "starter" ? "baseline reference" : "configured"} list`
                    : "Send matches to review."}
                </span>
              </label>
            ))}
            <label className="rationale">
              Organization terms to review
              <input
                className="entry"
                value={terms}
                placeholder="e.g., Company, product, division"
                onChange={(e) => setTerms(e.target.value)}
              />
            </label>
            <p>
              Comma-separated, 2–64 characters per term. Stored in policy
              revision history. Never enter passwords or secrets.
            </p>
            {dirty && (
              <div className="changes">
                <div className="line">
                  <strong>Live → draft</strong>
                  <button type="button" onClick={() => edit(active.config)}>
                    <RotateCcw />
                    Discard draft
                  </button>
                </div>
                <div className="diff">
                  {differences.map(([label, from, to]) => (
                    <div key={label}>
                      <b>{label}</b>
                      <span>{from}</span>
                      <ArrowRight />
                      <strong>{to}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {canAuthor && (
              <>
                <label className="rationale">
                  Reason for change
                  <input
                    className="entry"
                    value={reason}
                    maxLength={500}
                    onChange={(e) => justify(e.target.value)}
                    placeholder="Why should this rule change?"
                  />
                </label>
                <button
                  className="btn primary"
                  disabled={!dirty || !!problem}
                  onClick={() =>
                    perform(async () => {
                      const saved = await client.propose(
                        active.version,
                        next,
                        reason.trim(),
                      );
                      if (memory) memory.current = null;
                      edit(active.config);
                      await load();
                      note(
                        `Change request #${saved.id} submitted for independent review.`,
                      );
                    })
                  }
                >
                  <Check />
                  Submit for review
                </button>
                <p role="status">
                  {problem ||
                    (dirty
                      ? "Your draft stays in this tab until you reload or switch workspaces. Changes go live after independent approval."
                      : notice || "These rules match the live policy.")}
                </p>
              </>
            )}
          </fieldset>
        </section>

        <section className="checkpanel">
          <div className="line">
            <h2>
              <ShieldCheck />
              {canAuthor ? "Test a password" : "Policy access"}
            </h2>
            <small>ACTIVE · v{active.version}</small>
          </div>
          {canAuthor && (
            <p>
              Use a non-secret value to check the live rules. Never enter a real
              password.
            </p>
          )}
          {canAuthor ? (
            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                if (!field.current || busy) return;
                const value = field.current.value;
                field.current.value = "";
                measure(0);
                show(undefined);
                void perform(async () => show(await client.evaluate(value)));
              }}
            >
              <label className="rationale">
                Sample password
                <input
                  ref={field}
                  required
                  type="password"
                  className="entry"
                  autoComplete="new-password"
                  placeholder="Enter a sample password"
                  disabled={busy}
                  onChange={(e) => {
                    measure(Array.from(e.target.value.normalize("NFC")).length);
                    show(undefined);
                  }}
                />
              </label>
              <div className="length-check">
                <div className="line">
                  <span>Live length requirement</span>
                  <b>
                    {sampleLength} / {before.policy.minimum}
                  </b>
                </div>
                <div className="sample-meter" aria-hidden="true">
                  <i
                    className={
                      sampleLength >= before.policy.minimum ? "Allow" : ""
                    }
                    style={{
                      width:
                        Math.min(
                          100,
                          (sampleLength * 100) / before.policy.minimum,
                        ) + "%",
                    }}
                  />
                </div>
              </div>
              <button className="btn primary" disabled={busy || !sampleLength}>
                Test against live policy <ArrowRight />
              </button>
            </form>
          ) : (
            <p>
              Your assigned role ({roleLabels[workspace.role] ?? workspace.role}
              ) is read-only for policy edits and candidate evaluation.
            </p>
          )}
          <div aria-live="polite">
            {result && (
              <div className="verdict">
                <div className="line">
                  <b className={"badge " + result.decision}>
                    {result.decision}
                  </b>
                  <small>
                    v{result.version} · {result.code}
                  </small>
                </div>
                <p>{result.reason}</p>
                {result.version !== active.version && (
                  <p>
                    Active policy revision changed while evaluating. Reload the
                    editor to sync.
                  </p>
                )}
              </div>
            )}
          </div>
          <p>
            {canAuthor &&
              "Samples clear on submission and stay out of history and exports. "}
            {data.source === "starter"
              ? "This workspace uses the starter blocklist. "
              : ""}
            External breach databases are not queried.
          </p>
        </section>
      </div>

      <section className="history">
        <h2>Version history</h2>
        {data.revisions.map((r) => (
          <div key={r.version} className="line">
            <div>
              <b>
                v{r.version} · {new Date(r.created * 1000).toLocaleString()}
              </b>
              <p>
                Minimum length {r.config.policy.minimum} · Common blocklist{" "}
                {r.config.policy.common ? "On" : "Off"} · Organization screening{" "}
                {r.config.policy.organization ? "On" : "Off"}
              </p>
            </div>
            {r.version === active.version ? (
              <span className="badge Allow">Live</span>
            ) : (
              canAuthor && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    if (
                      (dirty || reason) &&
                      !confirm("Replace the current draft with these rules?")
                    )
                      return;
                    edit(r.config);
                    window.scrollTo(0, 0);
                  }}
                >
                  <RotateCcw />
                  Use as draft
                </button>
              )
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
