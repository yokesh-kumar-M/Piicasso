import { useGatewayHealth } from "./health";
import { eventLabel, termCount } from "./eventLabel";
import { useEffect, useState, useRef, type ReactNode } from "react";
import {
  motion,
  useReducedMotion,
  useMotionValue,
  useSpring,
  useTransform,
  useScroll,
} from "framer-motion";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ClipboardCheck,
  Copy,
  History,
  RefreshCw,
  ShieldCheck,
  KeyRound,
  BookOpen,
  ArrowDownToLine,
} from "lucide-react";
import { useAccount } from "./AccountContext";
import { Lock } from "./Lock";
import { EASE_VAULT } from "./Motion";
import type {
  Policies,
  Queue,
  AuditEvent,
  PreviewReport,
  Policy,
  Decision,
} from "../../../sdk/index.js";

export type Run = PreviewReport & { time: string; id: number };
const decisions: Decision[] = ["Allow", "Review", "Block"];
const stamp = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const sum = (run: Run, d: Decision) =>
  run.results.filter((r) => r.decision === d).length;
const transition = { duration: 0.4, ease: EASE_VAULT };
const name = (n: number) => "Run " + String(n).padStart(2, "0");

export function StudioTitle({
  page,
  title,
  caption,
  context,
  children,
}: {
  page: number;
  title: string;
  caption: string;
  context: string;
  children?: ReactNode;
}) {
  const target = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start 80px", "end start"],
  });
  // Hold a different view of the same assembly on each screen. Navigation
  // moves the existing playhead, so the film never restarts between sections.
  const position = [0.56, 0.37, 0.17, 0.95, 0.46, 0.79, 0.05][page];
  const offset = useMotionValue(position);
  useEffect(() => {
    offset.set(position);
  }, [offset, position]);
  const angle = useTransform(() =>
    Math.min(1, offset.get() + scrollYProgress.get() * 0.12),
  );
  const playhead = useSpring(angle, {
    damping: 30,
    stiffness: 200,
    restDelta: 0.001,
  });
  const split = title.lastIndexOf(" ");
  return (
    <div className="studio-cover" ref={target}>
      <div className="wrap cover-inner">
        <div className="cover-art">
          <Lock progress={playhead} still={!!reduced} />
        </div>
        <motion.div
          key={page}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={transition}
          className="heading-copy"
        >
          <div className="studio-eyebrow">{context}</div>
          <h1>
            {title.slice(0, split)} <em>{title.slice(split + 1)}</em>
          </h1>
          <p>{caption}</p>
        </motion.div>
        {children}
      </div>
    </div>
  );
}

export function Profile({ run }: { run: Run }) {
  return (
    <div className="run-profile">
      <div aria-hidden="true">
        {decisions.map((d) => (
          <motion.span
            key={d}
            className={d}
            initial={false}
            animate={{ width: (sum(run, d) * 100) / run.results.length + "%" }}
            transition={transition}
          />
        ))}
      </div>
      <small>
        {decisions
          .map((d) => sum(run, d) + " " + d.toLowerCase())
          .join("  ·  ")}
      </small>
    </div>
  );
}

type Summary = { policies: Policies; queue: Queue };
export function Overview({
  latest,
  simulationError,
}: {
  latest?: Run;
  simulationError: string;
}) {
  const { client, active } = useAccount();
  const health = useGatewayHealth();
  const [snapshot, setSnapshot] = useState<Summary>();
  const [activity, setActivity] = useState<AuditEvent[] | null>();
  const [refresh, reload] = useState(0);
  const [state, mark] = useState<"loading" | "ready" | "failed">("loading");
  const [updated, at] = useState("");
  const owner = active.role === "owner";
  const canPreview = owner || active.role === "author";
  useEffect(() => {
    let current = true;
    mark("loading");
    setActivity(undefined);
    client
      .audit(owner ? "workspace" : "personal")
      .then((page) => {
        if (current) setActivity(page.items);
      })
      .catch(() => {
        if (current) setActivity(null);
      });
    Promise.all([client.policies(), client.changes({ status: "pending" })])
      .then(([policies, queue]) => {
        if (!current) return;
        if (policies.revisions[0].version !== queue.active)
          throw Error("A revision was published");
        setSnapshot({ policies, queue });
        at(
          new Date().toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
          }),
        );
        mark("ready");
      })
      .catch(() => {
        if (current) mark("failed");
      });
    return () => {
      current = false;
    };
  }, [client, owner, refresh]);
  const revision = snapshot?.policies.revisions[0];
  const policy = revision?.config.policy;
  const pending = snapshot?.queue.pending;
  return (
    <div className="overview">
      <div className="line summary-head">
        <h2>Workspace snapshot</h2>
        <button
          className="btn quiet"
          onClick={() => reload((r) => r + 1)}
          disabled={state === "loading"}
        >
          <RefreshCw />
          {state === "loading"
            ? "Updating…"
            : state === "failed"
              ? "Retry"
              : "Refresh"}
          {updated && <small>As of {updated}</small>}
        </button>
      </div>
      {health === "Unreachable" && state !== "failed" && (
        <p role="status">
          The last gateway check failed. Refresh before relying on this
          snapshot.
        </p>
      )}
      {state === "failed" && (
        <p role="alert">
          Couldn’t refresh the policy and approval queue.{" "}
          {snapshot ? "Showing the previous snapshot." : "Try again."}
        </p>
      )}
      <section
        className="summary-band"
        aria-label="Workspace snapshot"
        aria-busy={state === "loading"}
      >
        <a href="#live">
          <div>
            <ShieldCheck /> Live policy <ArrowUpRight />
          </div>
          <strong>{revision ? "v" + revision.version : "—"}</strong>
          <span>
            {policy ? policy.minimum + "-character minimum" : "Active revision"}
          </span>
        </a>
        <a href="#approvals">
          <div>
            <ClipboardCheck /> Pending review <ArrowUpRight />
          </div>
          <strong>{pending ?? "—"}</strong>
          <span>
            {pending === 0
              ? "No requests waiting"
              : pending === 1
                ? "Request awaiting review"
                : "Requests awaiting review"}
          </span>
        </a>
        {!canPreview ? (
          <a href="#workspace/audit">
            <div>
              <History />
              Your activity
              <ArrowUpRight />
            </div>
            <strong>{activity ? activity.length : "—"}</strong>
            <span>Recent sign-in and security events</span>
          </a>
        ) : (
          <a href={latest ? "#history" : "#simulator"}>
            <div>
              <History /> Latest simulation <ArrowUpRight />
            </div>
            {latest ? (
              <>
                <strong>
                  {sum(latest, "Allow")}
                  <small> / {latest.results.length} allowed</small>
                </strong>
                <Profile run={latest} />
              </>
            ) : (
              <span>
                {simulationError
                  ? "Simulation unavailable"
                  : "No runs in this tab"}
              </span>
            )}
          </a>
        )}
      </section>
      <div className="duet">
        <section>
          <div className="line">
            <h2>Published rules</h2>
            <a className="text-link" href="#live">
              View policy <ArrowRight />
            </a>
          </div>
          {policy && snapshot && revision ? (
            <dl className="rule-index">
              {[
                ["Minimum length", policy.minimum + " characters"],
                [
                  "Common password list",
                  policy.common
                    ? snapshot.policies.blocklistSize.toLocaleString() +
                      " entries"
                    : "Off",
                ],
                [
                  "Organization screening",
                  policy.organization
                    ? termCount(revision.config.terms.length)
                    : "Off",
                ],
                ["Published", stamp(revision.created * 1000)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>
              {state === "failed"
                ? "Live rules unavailable."
                : "Loading rules…"}
            </p>
          )}
          <a className="btn" href={canPreview ? "#simulator" : "#approvals"}>
            {canPreview ? "Open simulator" : "View approvals"} <ArrowRight />
          </a>
        </section>
        <section>
          <div className="line">
            <h2>{owner ? "Workspace activity" : "Your activity"}</h2>
            <a className="text-link" href="#workspace/audit">
              Audit log <ArrowRight />
            </a>
          </div>
          {activity === undefined ? (
            <p>Loading activity…</p>
          ) : activity === null ? (
            <p>Activity unavailable. Refresh to retry.</p>
          ) : activity.length === 0 ? (
            <p>No events yet.</p>
          ) : (
            <ol className="event-timeline">
              {activity.slice(0, 5).map((event, i) => (
                <motion.li
                  key={event.id}
                  initial={{ opacity: 0, x: -5 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ ...transition, delay: i * 0.045 }}
                >
                  <span>{eventLabel(event.event)}</span>
                  <time>{stamp(event.at)}</time>
                </motion.li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

export function RunHistory({
  canPreview = true,
  runs,
  reuse,
  busy,
  error,
}: {
  canPreview?: boolean;
  runs: Run[];
  reuse: (p: Policy) => void;
  busy: boolean;
  error: string;
}) {
  const [chosen, choose] = useState<number>();
  const run = runs.find((r) => r.id === chosen) ?? runs[0];
  if (!run)
    return (
      <section className="vacant" role="status">
        <History />
        <h2>{busy ? "Running the first simulation…" : "No simulations yet"}</h2>
        <p>
          {canPreview
            ? error
            : "Simulation history is private to the owner or author who ran the preview."}
        </p>
        <a className="btn" href={canPreview ? "#simulator" : "#live"}>
          {canPreview ? "Open simulator" : "View live policy"} <ArrowRight />
        </a>
      </section>
    );
  const changed = run.results.filter((r) => r.live !== r.decision);
  return (
    <div className="run-browser">
      <section>
        <div className="line">
          <h2>Session runs</h2>
          <small>{runs.length} / 20</small>
        </div>
        <div className="run-list">
          {runs.map((item) => (
            <button
              key={item.id}
              aria-pressed={item === run}
              onClick={() => choose(item.id)}
            >
              <div className="line">
                <b>{name(item.id)}</b>
                <time>{item.time}</time>
              </div>
              <Profile run={item} />
            </button>
          ))}
        </div>
      </section>
      <section className="run-view">
        <motion.div
          key={run.id}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={transition}
        >
          <div className="line">
            <h2>{name(run.id)}</h2>
            <a
              className="btn"
              download={"piicasso-run-" + run.id + ".json"}
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(JSON.stringify(run, null, 2))
              }
            >
              <ArrowDownToLine /> Export JSON
            </a>
          </div>
          <p>
            {run.policy.minimum}-character minimum · Blocklist{" "}
            {run.policy.common ? "on" : "off"} · Term screening{" "}
            {run.policy.organization ? "on" : "off"}
          </p>
          <div className="bar-compare">
            {decisions.map((d) => {
              const count = sum(run, d),
                old = run.results.filter((r) => r.live === d).length;
              return (
                <div key={d}>
                  <span>{d}</span>
                  <div className="bar-scale">
                    <motion.b
                      className={d}
                      initial={{ width: 0 }}
                      animate={{
                        width: (count * 100) / run.results.length + "%",
                      }}
                      transition={transition}
                    />
                    <i
                      style={{
                        left: (old * 100) / run.results.length + "%",
                      }}
                    />
                  </div>
                  <strong>{count}</strong>
                  <small>
                    {count > old ? "+" : ""}
                    {count - old}
                  </small>
                </div>
              );
            })}
          </div>
          <h3>Changes from live v{run.version}</h3>
          <p>White marks show live decisions for the same inputs.</p>
          {!changed.length ? (
            <p>All decisions stayed the same.</p>
          ) : (
            changed.map((row) => (
              <div key={row.label} className="movement">
                <b>{row.label}</b>
                <span className={row.live}>{row.live}</span>
                <ArrowRight />
                <span className={row.decision}>{row.decision}</span>
              </div>
            ))
          )}
          <button
            disabled={busy}
            className="btn primary"
            onClick={() => reuse(run.policy)}
          >
            Reuse these rules <ArrowRight />
          </button>
        </motion.div>
      </section>
    </div>
  );
}

const examples = [
  {
    name: "Evaluate",
    file: "evaluate.ts",
    description:
      "Use an evaluation key on your server. Only Allow should permit a password change.",
    code: `import { Piicasso } from '@piicasso/sdk'

const client = new Piicasso({
  baseUrl: process.env.PIICASSO_URL,
  apiKey: process.env.PIICASSO_API_KEY
})

// Keep passwords out of logs and traces.
export async function checkCandidate(candidate: string) {
  const { decision, code, version } =
    await client.evaluate(candidate)
  return { decision, code, version }
}`,
  },
  {
    name: "Propose",
    file: "propose.ts",
    description:
      "Use a governance key belonging to an author or owner. An independent reviewer must approve the change.",
    code: `import { Piicasso } from '@piicasso/sdk'

const author = new Piicasso({
  baseUrl: process.env.PIICASSO_URL,
  apiKey: process.env.PIICASSO_AUTHOR_KEY
})

const { revisions } = await author.policies()
const { version, config } = revisions[0]
const next = {
  ...config,
  policy: { ...config.policy, minimum: 18 }
}
const request = await author.propose(
  version, next, 'Set the minimum length to 18'
)`,
  },
  {
    name: "Review",
    file: "review.ts",
    description:
      "Use a separate reviewer identity. Check the proposed rules and base version before approving.",
    code: `import { Piicasso } from '@piicasso/sdk'

const reviewer = new Piicasso({
  baseUrl: process.env.PIICASSO_URL,
  apiKey: process.env.PIICASSO_REVIEWER_KEY
})

const queue = await reviewer.changes({
  status: 'pending'
})

// Call only after explicit review.
export function approve(id: number, note: string) {
  return reviewer.approve(id, note)
}`,
  },
];
export function SdkGuide() {
  const [selected, choose] = useState(0);
  const [message, notify] = useState("");
  const sample = examples[selected];
  return (
    <div className="guide-grid">
      <section>
        <h2>
          <BookOpen /> Server setup
        </h2>
        <ol className="instructions">
          <li>
            <b>Install the SDK</b>
            <p>Install the supplied package in your backend service.</p>
            <code>npm install @piicasso/sdk</code>
          </li>
          <li>
            <b>Set the gateway URL</b>
            <p>Point PIICASSO_URL to the HTTPS origin of your gateway.</p>
          </li>
          <li>
            <b>Choose key permissions</b>
            <p>
              Keep API keys in server-side secret storage. Never include them in
              a browser bundle.
            </p>
            <a className="text-link" href="#workspace/keys">
              <KeyRound /> Manage API keys <ArrowRight />
            </a>
          </li>
        </ol>
        <a className="btn" href="/openapi.yaml">
          OpenAPI reference <ArrowUpRight />
        </a>
      </section>
      <section className="workbench">
        <div className="example-nav">
          {examples.map((item, index) => (
            <button
              key={item.name}
              aria-pressed={selected === index}
              onClick={() => {
                choose(index);
                notify("");
              }}
            >
              {item.name}
            </button>
          ))}
        </div>
        <motion.div
          key={selected}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={transition}
        >
          <p>{sample.description}</p>
          <div className="line">
            <small>{sample.file}</small>
            <button
              className="text-link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(sample.code);
                  notify("Copied");
                } catch {
                  notify("Select the code to copy it manually.");
                }
              }}
            >
              {message === "Copied" ? <Check /> : <Copy />} Copy code
            </button>
          </div>
          <pre tabIndex={0}>
            <code>
              {sample.code.split("\n").map((line, i) => (
                <span
                  key={i}
                  className={line.trim().startsWith("//") ? "comment" : ""}
                >
                  {line}
                  {"\n"}
                </span>
              ))}
            </code>
          </pre>
        </motion.div>
        <div role="status">{message}</div>
        <details>
          <summary>
            How to handle decisions <ChevronDown />
          </summary>
          <p>
            Allow lets the change proceed. Review needs a person to check the
            result. Block rejects the candidate. Stop the change if the gateway
            cannot respond.
          </p>
        </details>
      </section>
    </div>
  );
}
