import { actorLabel } from "./eventLabel";
import { useAccount } from "./AccountContext";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  RefreshCw,
  Search,
  ShieldCheck,
  Check,
  X,
  Undo2,
} from "lucide-react";
import {
  type Change,
  type ChangeStatus,
  type Queue,
} from "../../../sdk/index.js";

const states = [
  "pending",
  "approved",
  "rejected",
  "withdrawn",
  "superseded",
] as const;
const statusLabels: Record<ChangeStatus, string> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  superseded: "Superseded",
};
const when = (t: number) => new Date(t * 1000).toLocaleString();
const on = (b: boolean) => (b ? "On" : "Off");
type Action = "approve" | "reject" | "withdraw";
const actionLabels: Record<Action, string> = {
  approve: "Approve and activate",
  reject: "Reject request",
  withdraw: "Withdraw request",
};

function Diff({ item }: { item: Change }) {
  const a = item.before,
    b = item.proposed;
  const fmtTerms = (list: string[]) =>
    list.length ? list.join(", ") : "None configured";
  const rows = [
    [
      "Minimum password length",
      String(a.policy.minimum),
      String(b.policy.minimum),
    ],
    ["Common password blocklist", on(a.policy.common), on(b.policy.common)],
    [
      "Organization term screening",
      on(a.policy.organization),
      on(b.policy.organization),
    ],
    ["Organization terms to review", fmtTerms(a.terms), fmtTerms(b.terms)],
  ];
  return (
    <div className="diff">
      {rows
        .filter(([, old, next]) => old !== next)
        .map(([label, old, next]) => (
          <div key={label}>
            <b>{label}</b>
            <span>{old}</span>
            <ArrowRight />
            <strong>{next}</strong>
          </div>
        ))}
    </div>
  );
}

export default function Reviews({ edit }: { edit: () => void }) {
  const { client, active: workspace, user } = useAccount();

  const [queue, setQueue] = useState<Queue>(),
    [status, setStatus] = useState<ChangeStatus | "">("pending"),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [notice, note] = useState("");
  const [target, choose] = useState<{ item: Change; action: Action }>();
  const [comment, write] = useState(""),
    [dialogError, warn] = useState("");

  const modal = useRef<HTMLDialogElement>(null);
  const [query, search] = useState("");
  const [members, setMembers] = useState(new Map<string, string>());
  useEffect(() => {
    let current = true;
    client
      .access()
      .then(({ members }) => {
        if (current) setMembers(new Map(members.map((m) => [m.uid, m.name])));
      })
      .catch(() => {
        /* The queue still works with short IDs. */
      });
    return () => {
      current = false;
    };
  }, [client]);
  const actor = (uid: string) => actorLabel(uid, members, user.id);
  const matches = queue?.items.filter((item) =>
    [
      "#" + item.id,
      item.reason,
      item.author,
      members.get(item.author),
      actor(item.author),
      item.resolution?.comment,
      item.resolution && actor(item.resolution.actor),
      item.resolution && members.get(item.resolution.actor),
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  async function load(filter: ChangeStatus | "", before?: number) {
    setBusy(true);
    fail("");
    try {
      const next = await client.changes({
        status: filter || undefined,
        before,
      });
      setQueue((old) =>
        before && old
          ? { ...next, items: [...old.items, ...next.items] }
          : next,
      );
      if (filter !== status) search("");
      setStatus(filter);
    } catch (e) {
      fail(
        (e as Error).message +
          ". Refresh the queue before recording a decision.",
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load("pending");
  }, []);
  function open(item: Change, action: Action) {
    choose({ item, action });
    write("");
    warn("");
    note("");
  }
  useEffect(() => {
    if (target && modal.current && !modal.current.open) {
      modal.current.showModal();
      modal.current.querySelector("input")?.focus({ preventScroll: true });
    }
  }, [target]);
  async function decide() {
    if (!target || busy) return;
    const { item, action } = target;
    setBusy(true);
    warn("");
    try {
      const result = await client[action](item.id, comment.trim());
      modal.current?.close();
      note(
        `Request #${item.id} marked ${statusLabels[result.status as ChangeStatus] ?? result.status}.` +
          (result.resolution?.version
            ? ` Version ${result.resolution.version} is now active.`
            : ""),
      );
      search("");
      await load(status);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="reviews">
      <section className="queuebar">
        <div className="review-emblem" aria-hidden="true">
          <ShieldCheck />
        </div>
        <div>
          <small>ACTIVE VERSION</small>
          <h2>{queue ? "v" + queue.active : "Loading…"}</h2>
        </div>
        <div>
          <small>PENDING REVIEW</small>
          <h2>{queue?.pending ?? "—"}</h2>
        </div>
        {["owner", "author"].includes(workspace.role) && (
          <button className="btn primary" onClick={edit}>
            Draft a change <ArrowRight />
          </button>
        )}
      </section>
      <section className="requests">
        <div className="line">
          <h2>Change requests</h2>
          <div className="tools">
            <label className="search">
              <Search />
              <input
                type="search"
                aria-label="Search loaded requests"
                placeholder="Search loaded requests"
                value={query}
                onChange={(e) => search(e.currentTarget.value)}
              />
            </label>
            <select
              aria-label="Filter change requests by status"
              disabled={busy}
              value={status}
              onChange={(e) => {
                note("");
                void load(e.target.value as ChangeStatus | "");
              }}
            >
              <option value="">All statuses</option>
              {states.map((s) => (
                <option key={s} value={s}>
                  {statusLabels[s]}
                </option>
              ))}
            </select>
            <button
              className="btn"
              disabled={busy}
              onClick={() => load(status)}
            >
              <RefreshCw />
              Refresh
            </button>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {queue && !queue.items.length && !error && (
          <div className="emptyQueue">
            <ShieldCheck />
            <h2>
              {status === "pending"
                ? "Approval queue is clear"
                : "No change requests match this status"}
            </h2>
            <p>
              {status === "pending"
                ? "New proposals will appear here for independent review."
                : "Choose another status to see more requests."}
            </p>
          </div>
        )}
        {busy && (
          <div className="loading-note" role="status">
            Updating the queue…
          </div>
        )}
        {queue && queue.items.length > 0 && !matches?.length && (
          <p role="status">No matches in the loaded requests.</p>
        )}
        {matches?.map((item) => (
          <article key={item.id}>
            <div className="line">
              <b>
                Request #{item.id} · Base v{item.base}
              </b>
              <span
                className={
                  "badge " +
                  (item.status === "approved"
                    ? "Allow"
                    : item.status === "rejected"
                      ? "Block"
                      : item.status === "pending"
                        ? "Review"
                        : "Neutral")
                }
              >
                {statusLabels[item.status] ?? item.status}
              </span>
            </div>
            <h3>{item.reason}</h3>
            <p>
              Submitted by <span title={item.author}>{actor(item.author)}</span>{" "}
              · {when(item.created)}
            </p>
            <div className="comparison-title">
              Version {item.base} <ArrowRight /> Proposed rules
            </div>
            <Diff item={item} />
            {item.resolution ? (
              <div className={"decision " + item.status}>
                <b>
                  {item.status === "withdrawn" ? "Withdrawn by" : "Decided by"}{" "}
                  <span title={item.resolution.actor}>
                    {actor(item.resolution.actor)}
                  </span>{" "}
                  · {when(item.resolution.at)}
                  {item.resolution.version
                    ? ` · Activated v${item.resolution.version}`
                    : ""}
                </b>
                <p>{item.resolution.comment}</p>
              </div>
            ) : (
              <div className="actions">
                {(["withdraw", "reject", "approve"] as const)
                  .filter((a) =>
                    a === "withdraw"
                      ? item.author === user.id &&
                        ["owner", "author"].includes(workspace.role)
                      : workspace.role === "reviewer" &&
                        item.author !== user.id,
                  )
                  .map((a) => (
                    <button
                      key={a}
                      disabled={busy || !!error}
                      className={"btn " + (a === "approve" ? "primary" : "")}
                      onClick={() => open(item, a)}
                    >
                      {a === "approve" ? (
                        <Check />
                      ) : a === "reject" ? (
                        <X />
                      ) : (
                        <Undo2 />
                      )}
                      {actionLabels[a]}
                    </button>
                  ))}
              </div>
            )}
          </article>
        ))}
        {queue?.next && (
          <button
            className="btn"
            disabled={busy}
            onClick={() => load(status, queue.next!)}
          >
            Load earlier requests
          </button>
        )}
      </section>
      <dialog
        ref={modal}
        aria-labelledby="decision-title"
        onClose={() => choose(undefined)}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        {target && (
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              void decide();
            }}
          >
            <h2 id="decision-title">
              {actionLabels[target.action]} · #{target.item.id}
            </h2>
            <p>
              {target.action === "approve"
                ? "Approving activates this policy immediately and supersedes any other pending requests against the same base version."
                : "This closes the change request without modifying the active policy."}
            </p>
            <Diff item={target.item} />
            <label>
              Reason for decision
              <input
                required
                minLength={3}
                maxLength={500}
                value={comment}
                onChange={(e) => write(e.target.value)}
                placeholder="Explain your decision"
              />
            </label>
            {dialogError && <p role="alert">{dialogError}</p>}
            <div className="actions">
              <button
                type="button"
                disabled={busy}
                className="btn"
                onClick={() => modal.current?.close()}
              >
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy || comment.trim().length < 3}
              >
                {actionLabels[target.action]}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
