import {
  Overview,
  RunHistory,
  SdkGuide,
  StudioTitle,
  type Run,
} from "./StudioPanels";
import { useAccount } from "./AccountContext";
import { AccountGate, Manage } from "./Account";
import Reviews from "./Reviews";
import Live, { type PolicyDraft } from "./Live";
import { useEffect, useRef, useState } from "react";

import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  PanelsTopLeft,
  Braces,
  Check,
  ChevronDown,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  CircleX,
  ClipboardCheck,
  Download,
  History,
  ListFilter,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  PiicassoError,
  type Policy,
  type Revision,
  type Decision,
} from "../../../sdk/index.js";
import "@fontsource-variable/manrope";
import "@fontsource-variable/ibm-plex-sans";
import "./tokens.css";
import "./studio.css";
import "./polish.css";
import { EASE_VAULT } from "./Motion";

const decisions: Decision[] = ["Allow", "Review", "Block"];
const symbols = { Allow: CircleCheck, Review: CircleMinus, Block: CircleX };

const navLabels = [
  "Simulator",
  "History",
  "SDK",
  "Live policy",
  "Approvals",
  "Workspace",
  "Overview",
];
const pageTitles = [
  "Policy simulator",
  "Run history",
  "SDK guide",
  "Live policy",
  "Change approvals",
  "Workspace & access",
  "Studio overview",
];
const pageDescriptions = [
  "Compare candidate decisions against the current workspace policy.",
  "Review the last 20 runs in this tab. Reloading the page clears this history.",
  "Connect your backend to the gateway with a scoped API key.",
  "Test the active rules or draft a change for independent review.",
  "Compare proposed rules with the current version and record your decision.",
  "Manage team access, keys, recovery codes and audit events.",
  "Live rules, pending changes and recent activity in one place.",
];
const roleLabels: Record<string, string> = {
  owner: "Owner",
  author: "Policy author",
  reviewer: "Reviewer",
  viewer: "Viewer",
};

type Case = Run["results"][number];
const count = (rows: Case[], d: Decision) =>
  rows.filter((r) => r.decision === d).length;
const pad = (n: number) => String(n).padStart(2, "0");

function Wheel({
  rows,
  filter,
  onPick,
}: {
  rows: Case[];
  filter: string;
  onPick: (r: Case) => void;
}) {
  const sorted = decisions.flatMap((d) => rows.filter((r) => r.decision === d));
  const [hover, setHover] = useState<Case>();
  return (
    <svg
      className="wheel"
      viewBox="-132 -132 264 264"
      aria-label="Evaluation verdict distribution"
    >
      {Array.from({ length: 120 }, (_, i) => (
        <path
          key={i}
          d={i % 10 ? "M0 -117V-121" : "M0 -114V-126"}
          stroke={i % 10 ? "rgba(255,255,255,0.16)" : "rgba(230,193,133,0.52)"}
          strokeWidth={i % 10 ? 1 : 1.2}
          transform={"rotate(" + i * 3 + ")"}
        />
      ))}
      <circle
        r="74"
        fill="none"
        stroke="rgba(255,255,255,0.14)"
        strokeDasharray="1 5"
      />
      {sorted.map((r, i) => (
        <circle
          key={r.label}
          className={r.decision}
          r="94"
          pathLength={sorted.length * 100}
          strokeDasharray={"93 " + (sorted.length * 100 - 93)}
          strokeWidth={hover === r ? 30 : 25}
          fill="none"
          stroke="currentColor"
          transform={
            "rotate(" + (-90 + ((i + 0.035) * 360) / sorted.length) + ")"
          }
          opacity={
            hover
              ? hover === r
                ? 1
                : 0.25
              : filter === "All" || filter === r.decision
                ? 0.96
                : 0.22
          }
          role="button"
          tabIndex={0}
          aria-label={"Show " + r.label + " · " + r.decision}
          onFocus={() => setHover(r)}
          onBlur={() => setHover(undefined)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setHover(undefined);
              onPick(r);
            }
          }}
          onMouseEnter={() => setHover(r)}
          onMouseLeave={() => setHover(undefined)}
          onClick={() => {
            setHover(undefined);
            onPick(r);
          }}
        >
          <title>
            {r.label} · {r.decision}
          </title>
        </circle>
      ))}
      <text y="8" textAnchor="middle" className="total">
        {hover ? "#" + pad(rows.indexOf(hover) + 1) : rows.length}
      </text>
      <text y="32" textAnchor="middle" className="caption">
        {hover
          ? hover.decision.toUpperCase()
          : rows.length === 1
            ? "CANDIDATE"
            : "CANDIDATES"}
      </text>
    </svg>
  );
}

function Studio() {
  const { active, client } = useAccount();
  const allowed = active.role === "owner" || active.role === "author";
  const [revision, setRevision] = useState<Revision>();
  const [refresh, reload] = useState(0);
  const candidates = useRef<HTMLDivElement>(null);
  const [fields, resize] = useState(1);
  // AccountGate remounts this tree on any user, role or workspace change.
  const policyDraft = useRef<PolicyDraft | null>(null);
  const links = [
    "simulator",
    "history",
    "sdk",
    "live",
    "approvals",
    "workspace",
    "overview",
  ];
  const route = () => {
    const index = links.indexOf(location.hash.slice(1).split("/")[0]);
    return index < 0 ? 6 : index;
  };
  const go = (i: number) => {
    location.hash = links[i];
  };
  const [page, setPage] = useState(route),
    [selection, set] = useState<Policy>(),
    [runs, save] = useState<Run[]>([]);
  const resultsPanel = useRef<HTMLElement>(null);
  const [incomplete, flagMissing] = useState(false);
  const [revealRun, setRevealRun] = useState(false);
  useEffect(() => {
    if (!revealRun) return;
    setRevealRun(false);
    const panel = resultsPanel.current;
    if (
      page === 0 &&
      panel &&
      (panel.getBoundingClientRect().top > window.innerHeight * 0.6 ||
        panel.getBoundingClientRect().bottom < 160)
    ) {
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")
          .matches
          ? "instant"
          : "smooth",
        block: "start",
      });
    }
  }, [revealRun, page]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    document.title = pageTitles[page] + " · PIICASSO";
    document
      .querySelector<HTMLElement>(".studio-header [aria-current=page]")
      ?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
  }, [page]);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [filter, select] = useState("All"),
    [query, search] = useState(""),
    [changed, compare] = useState(false);
  const guide = useRef<HTMLDialogElement>(null),
    list = useRef<HTMLElement>(null);
  const latest = runs[0],
    policy = selection ?? revision?.config.policy,
    rows = latest?.results ?? [];
  const dirty =
    latest &&
    policy &&
    (latest.version !== revision?.version ||
      Object.keys(policy).some(
        (k) => policy[k as keyof Policy] !== latest.policy[k as keyof Policy],
      ));
  useEffect(() => {
    const update = () => {
      setPage(route());
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const different = (r: Case) => r.live !== r.decision;
  const visible = rows.filter(
    (r) =>
      (!changed || different(r)) &&
      (filter === "All" || r.decision === filter) &&
      (r.label + " " + r.reason)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function reset() {
    select("All");
    search("");
    compare(false);
  }
  async function run(settings: Policy) {
    if (!revision || !candidates.current || busy) return;
    const inputs = Array.from(candidates.current.querySelectorAll("input"));
    const values = inputs.map((input) => input.value);
    const missing = inputs.find((input) => !input.value);
    if (missing) {
      flagMissing(true);
      missing.focus();
      return;
    }
    flagMissing(false);
    inputs.forEach((input) => {
      input.value = "";
    });
    wait(true);
    fail("");
    try {
      const report = await client.preview(revision.version, settings, values);
      save((old) =>
        [
          {
            ...report,
            id: (old[0]?.id ?? 0) + 1,
            time: new Date().toLocaleTimeString("en-GB"),
          },
          ...old,
        ].slice(0, 20),
      );
      reset();
      setRevealRun(true);
    } catch (e) {
      if (e instanceof PiicassoError && e.status === 409) {
        set(undefined);
        reload((i) => i + 1);
        fail(
          "The live policy changed. Review the updated rules and enter candidates again.",
        );
      } else
        fail(
          (e instanceof Error ? e.message : "Preview unavailable") +
            ". Enter candidates again to retry.",
        );
    } finally {
      values.fill("");
      wait(false);
    }
  }
  useEffect(() => {
    if (page !== 0 || !allowed) return;
    let current = true;
    setRevision(undefined);
    if (!refresh) fail("");
    resize(1);
    flagMissing(false);
    client
      .policies()
      .then(({ revisions }) => {
        if (!current) return;
        const live = revisions[0];
        setRevision(live);
        if (!live.config.terms.length)
          set((existing) =>
            existing?.organization
              ? { ...existing, organization: false }
              : existing,
          );
      })
      .catch(() => {
        if (current) fail("Could not load live rules.");
      });
    return () => {
      current = false;
    };
  }, [page, client, allowed, refresh]);
  const step = (n: number) =>
    policy && set({ ...policy, minimum: Math.min(128, Math.max(8, n)) });

  return (
    <MotionConfig reducedMotion="user">
      <div className="studio-shell">
        <header className="studio-header">
          <div className="wrap mast">
            <a href="/" className="wordmark">
              <img
                className="signature"
                src="/piicasso.svg"
                alt="PIICASSO"
                width="156"
                height="32"
              />
            </a>
            <nav aria-label="Studio navigation">
              {[6, 3, 4, 0, 1, 2].map((i) => {
                const Icon = [
                  SlidersHorizontal,
                  History,
                  Braces,
                  ShieldCheck,
                  ClipboardCheck,
                  undefined,
                  PanelsTopLeft,
                ][i];
                const isActive = page === i;
                return (
                  <button
                    key={i}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => go(i)}
                  >
                    {Icon && <Icon />}
                    <span>{navLabels[i]}</span>
                    {isActive && (
                      <motion.span
                        layoutId="studio-nav-line"
                        className="nav-indicator"
                        transition={{ duration: 0.32, ease: EASE_VAULT }}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
            <button
              className="workspaceButton"
              onClick={() => go(5)}
              aria-label={"Workspace settings for " + active.name}
              aria-current={page === 5 ? "page" : undefined}
              title="Workspace settings"
            >
              <span>{active.name}</span>
              <ChevronDown />
            </button>
            <button
              aria-label="Open Policy Studio guide"
              className="help"
              title="Studio guide"
              onClick={() => guide.current?.showModal()}
            >
              <CircleHelp />
            </button>
          </div>
        </header>

        <dialog ref={guide} aria-label="Studio guide">
          <button
            className="right"
            aria-label="Close guide"
            onClick={() => guide.current?.close()}
          >
            <X />
          </button>
          <h2>Studio guide</h2>
          <p>
            Use <strong>Live policy</strong> to draft a rule or test a sample. A
            separate reviewer must approve a change before it takes effect.
          </p>
          <p>
            In <strong>Simulator</strong>, select a chart segment to find its
            candidate. Select <strong>Changes only</strong> to see differences
            from the live policy.
          </p>
          <p>
            History keeps the latest 20 simulations in this tab until you
            reload. Export a run as JSON to keep it. Published rules and audit
            events are saved in the workspace.
          </p>
        </dialog>
        <StudioTitle
          title={pageTitles[page]}
          page={page}
          context={
            active.name + "  /  " + (roleLabels[active.role] ?? active.role)
          }
          caption={
            page === 3 && !allowed
              ? "Inspect published rules and compare earlier versions."
              : page === 4 && active.role !== "reviewer"
                ? "Track change requests and compare each proposal with its base version."
                : pageDescriptions[page]
          }
        >
          {page === 0 && allowed && policy && revision && (
            <div className="actions">
              {latest && (
                <a
                  className="btn"
                  download={"piicasso-simulation-run-" + latest.id + ".json"}
                  href={
                    "data:application/json;charset=utf-8," +
                    encodeURIComponent(JSON.stringify(latest, null, 2))
                  }
                >
                  <Download />
                  Export JSON
                </a>
              )}
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => run(policy)}
              >
                <Play fill="currentColor" />
                {busy ? "Evaluating…" : error ? "Try again" : "Run simulation"}
              </button>
            </div>
          )}
        </StudioTitle>
        <main className="wrap studio-main" aria-label={pageTitles[page]}>
          <AnimatePresence mode="wait">
            <motion.div
              key={page}
              initial={{ opacity: 0, y: 9 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }}
              transition={{ duration: 0.28, ease: EASE_VAULT }}
            >
              {page === 0 && !allowed ? (
                <section className="vacant">
                  <ShieldCheck />
                  <h2>Candidate access required</h2>
                  <p>Only owners and policy authors can evaluate candidates.</p>
                  <a className="btn" href="#live">
                    View live policy
                  </a>
                </section>
              ) : page === 0 && (!revision || !policy) ? (
                <section role="status">
                  {error || "Loading live rules…"}
                  {error && (
                    <button
                      className="btn"
                      onClick={() => {
                        fail("");
                        reload((i) => i + 1);
                      }}
                    >
                      Retry
                    </button>
                  )}
                </section>
              ) : page === 0 && revision && policy ? (
                <>
                  {error && <p role="alert">{error}</p>}
                  <div className="panels">
                    <section className="settings">
                      <div className="line">
                        <h2>Preview rules · v{revision.version}</h2>
                        <button
                          disabled={busy}
                          onClick={() => {
                            set(undefined);
                            fail("");
                            reload((i) => i + 1);
                          }}
                        >
                          <RotateCcw />
                          Reset
                        </button>
                      </div>
                      <fieldset disabled={busy}>
                        <div className="line">
                          <label htmlFor="length">
                            Minimum password length
                          </label>
                          <div className="step">
                            <button
                              aria-label="Decrease minimum length"
                              disabled={policy.minimum === 8}
                              onClick={() => step(policy.minimum - 1)}
                            >
                              <Minus />
                            </button>
                            <b>{policy.minimum}</b>
                            <button
                              aria-label="Increase minimum length"
                              disabled={policy.minimum === 128}
                              onClick={() => step(policy.minimum + 1)}
                            >
                              <Plus />
                            </button>
                          </div>
                        </div>
                        <input
                          id="length"
                          type="range"
                          min={8}
                          max={128}
                          value={policy.minimum}
                          onChange={(e) => step(+e.target.value)}
                          style={{
                            background:
                              "linear-gradient(90deg, var(--accent) " +
                              ((policy.minimum - 8) / 120) * 100 +
                              "%, rgba(255,255,255,0.12) 0)",
                          }}
                        />
                        <div className="scale">
                          {[8, 32, 56, 80, 104, 128].map((n) => (
                            <span key={n}>{n}</span>
                          ))}
                        </div>
                        {(["common", "organization"] as const).map((key, i) => (
                          <label className="rule" key={key}>
                            <input
                              type="checkbox"
                              role="switch"
                              disabled={
                                key === "organization" &&
                                !revision.config.terms.length
                              }
                              checked={policy[key]}
                              onChange={() =>
                                set({ ...policy, [key]: !policy[key] })
                              }
                            />
                            {i
                              ? "Organization term screening"
                              : "Common password blocklist"}
                            <span>
                              {i
                                ? revision.config.terms.length
                                  ? "Use published organization terms."
                                  : "Publish organization terms to enable this rule."
                                : "Use the server’s configured blocklist."}
                            </span>
                          </label>
                        ))}
                        <div
                          className="preview-inputs"
                          ref={candidates}
                          onInput={() => {
                            if (
                              incomplete &&
                              !Array.from(
                                candidates.current?.querySelectorAll("input") ??
                                  [],
                              ).some((i) => !i.value)
                            )
                              flagMissing(false);
                          }}
                        >
                          <h3>Candidates</h3>
                          <p>
                            Use non-secret values. Inputs clear on submission
                            and stay out of history and exports.
                          </p>
                          {Array.from({ length: fields }, (_, i) => (
                            <input
                              key={i}
                              className="entry"
                              type="password"
                              autoComplete="off"
                              aria-label={"Candidate " + (i + 1)}
                              aria-describedby={
                                incomplete ? "missing-candidate" : undefined
                              }
                              placeholder={"Candidate " + (i + 1)}
                              maxLength={4096}
                            />
                          ))}
                          {incomplete && (
                            <p role="alert" id="missing-candidate">
                              Enter a value for each candidate.
                            </p>
                          )}
                          <div className="line">
                            <button
                              className="text-link"
                              disabled={fields >= 12}
                              onClick={() => resize(fields + 1)}
                            >
                              <Plus />
                              Add candidate
                            </button>
                            {fields > 1 && (
                              <button
                                className="text-link"
                                onClick={() => {
                                  resize(fields - 1);
                                  flagMissing(false);
                                }}
                              >
                                <Minus />
                                Remove last
                              </button>
                            )}
                          </div>
                          <button
                            className="btn primary"
                            onClick={() => run(policy)}
                          >
                            <Play />
                            Compare with live policy
                          </button>
                        </div>
                      </fieldset>
                    </section>

                    <section
                      className="results"
                      ref={resultsPanel}
                      tabIndex={-1}
                      aria-label="Decision breakdown"
                    >
                      <div className="line">
                        <h2>Decision breakdown</h2>
                        <small>
                          {latest
                            ? "RUN " + pad(latest.id) + "  ·  " + latest.time
                            : "AWAITING RUN"}
                        </small>
                      </div>
                      {latest ? (
                        <>
                          <div className="viz">
                            <Wheel
                              key={latest.id}
                              rows={rows}
                              filter={filter}
                              onPick={(r) => {
                                reset();
                                search(r.label);
                                list.current?.focus({ preventScroll: true });
                                list.current?.scrollIntoView({
                                  block: "start",
                                });
                              }}
                            />
                            <div className="legend">
                              {decisions.map((d) => {
                                const c = count(rows, d);
                                const pct = (c * 100) / rows.length;
                                return (
                                  <button
                                    key={d}
                                    aria-pressed={filter === d}
                                    onClick={() => {
                                      reset();
                                      select(filter === d ? "All" : d);
                                    }}
                                  >
                                    <div className="legend-row">
                                      <i className={d} />
                                      <em>{d}</em>
                                      <strong>{c}</strong>
                                      <span>{pct.toFixed(1)}%</span>
                                    </div>
                                    <div className="legend-track">
                                      <span
                                        className={d}
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                          <p className="chart-hint">
                            Choose a segment to inspect a case or a decision to
                            filter the results.
                          </p>
                          <div className="status" aria-live="polite">
                            {dirty ? (
                              <>
                                <i />
                                Rules changed. Run the simulation to update
                                results.
                              </>
                            ) : (
                              <>
                                <Check /> {rows.filter(different).length}{" "}
                                changed vs live v{latest.version}
                              </>
                            )}
                            <span>
                              {latest.policy.minimum}-char min ·{" "}
                              {1 +
                                Number(latest.policy.common) +
                                Number(latest.policy.organization)}{" "}
                              active rules
                            </span>
                          </div>
                        </>
                      ) : (
                        <p>
                          {busy
                            ? "Evaluating candidates…"
                            : "Enter candidates to compare these rules with the live policy."}
                        </p>
                      )}
                    </section>
                  </div>

                  {latest && (
                    <section
                      className="cases"
                      tabIndex={-1}
                      aria-label="Test results"
                      ref={list}
                    >
                      <div className="line">
                        <h2>
                          Test results <small>{visible.length}</small>
                        </h2>
                        <div className="tools">
                          {latest && (
                            <button
                              aria-pressed={changed}
                              onClick={() => compare(!changed)}
                            >
                              Changes only ({rows.filter(different).length})
                            </button>
                          )}
                          <label className="search">
                            <Search />
                            <input
                              type="search"
                              aria-label="Search candidates or reasons"
                              placeholder="Search candidates"
                              value={query}
                              onChange={(e) => search(e.target.value)}
                            />
                          </label>
                          <label className="select">
                            <ListFilter />
                            <select
                              aria-label="Filter by decision"
                              value={filter}
                              onChange={(e) => select(e.target.value)}
                            >
                              {["All", ...decisions].map((d) => (
                                <option key={d} value={d}>
                                  {d === "All" ? "All decisions" : d}
                                </option>
                              ))}
                            </select>
                            <ChevronDown />
                          </label>
                        </div>
                      </div>
                      {(changed || query || filter !== "All") &&
                        visible.length > 0 && (
                          <div className="filter-info">
                            <span role="status">
                              {visible.length} of {rows.length} candidates shown
                            </span>
                            <button className="text-link" onClick={reset}>
                              Clear filters <X />
                            </button>
                          </div>
                        )}
                      <div className="row headings">
                        <span>Case</span>
                        <span>Candidate</span>
                        <span>Decision</span>
                        <span>Reason</span>
                      </div>
                      {visible.map((r) => {
                        const Icon = symbols[r.decision];
                        return (
                          <div className="row" key={r.label}>
                            <small>{pad(rows.indexOf(r) + 1)}</small>
                            <b>{r.label}</b>
                            <span className={"badge " + r.decision}>
                              {Icon && <Icon />}
                              {r.decision}
                            </span>
                            <span>
                              {different(r) && <b>Live: {r.live} · </b>}
                              {r.reason}
                            </span>
                          </div>
                        );
                      })}
                      {!visible.length && (
                        <div className="line">
                          No evaluation candidates match your current filters.
                          <button className="btn" onClick={reset}>
                            Clear filters
                          </button>
                        </div>
                      )}
                    </section>
                  )}
                </>
              ) : page === 5 ? (
                <Manage />
              ) : page === 4 ? (
                <Reviews edit={() => go(3)} />
              ) : page === 3 ? (
                <Live memory={policyDraft} reviews={() => go(4)} />
              ) : page === 1 ? (
                <RunHistory
                  canPreview={allowed}
                  runs={runs}
                  error={error}
                  busy={busy}
                  reuse={(rules) => {
                    reset();
                    fail("");
                    set(rules);
                    go(0);
                  }}
                />
              ) : page === 6 ? (
                <Overview latest={latest} simulationError={error} />
              ) : (
                <SdkGuide />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </MotionConfig>
  );
}

export function StudioApp() {
  return (
    <AccountGate>
      <Studio />
    </AccountGate>
  );
}
