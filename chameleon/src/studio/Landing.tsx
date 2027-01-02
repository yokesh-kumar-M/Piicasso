import { Lock } from "./Lock";
import { startHealthChecks, useGatewayHealth } from "./health";
import { createRoot } from "react-dom/client";
import { useRef, useState, useSyncExternalStore } from "react";
import {
  motion,
  MotionConfig,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  AnimatePresence,
  useMotionValueEvent,
} from "framer-motion";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDown,
  Check,
  Copy,
  Menu,
  X,
  ShieldCheck,
  Braces,
  Server,
  GitPullRequest,
  LockKeyhole,
  Users,
  ScrollText,
} from "lucide-react";
import "@fontsource-variable/manrope";
import "@fontsource-variable/ibm-plex-sans";
import "./tokens.css";
import "./landing.css";

const ease = [0.22, 1, 0.36, 1] as const;
const paths = [
  ["Workflow", "workflow"],
  ["Security", "security"],
  ["Developers", "developers"],
];
const enter = {
  initial: { y: 22, opacity: 0 },
  whileInView: { y: 0, opacity: 1 },
  viewport: { once: true, amount: 0.12 },
  transition: { duration: 0.65, ease },
};

function Brand() {
  return (
    <a className="brand" href="/">
      <img
        className="signature"
        src="/piicasso.svg"
        alt="PIICASSO"
        width="146"
        height="32"
      />
    </a>
  );
}

function Header() {
  const [open, toggle] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <header
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          toggle(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="frame top">
        <Brand />
        <nav id="links" aria-label="Main" data-open={open}>
          {paths.map(([label, id]) => (
            <a onClick={() => toggle(false)} href={"#" + id} key={id}>
              {label}
            </a>
          ))}
          <a href="/openapi.yaml" onClick={() => toggle(false)}>
            API reference <ArrowUpRight size={14} />
          </a>
          <a className="compact" href="/console.html">
            Sign in
          </a>
        </nav>
        <a className="signin" href="/console.html">
          Sign in
        </a>
        <a className="action ink" href="/console.html?mode=create">
          Get started <ArrowUpRight />
        </a>
        <button
          className="compact"
          ref={trigger}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="links"
          onClick={() => toggle(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  );
}

const compact = window.matchMedia("(max-height:535px)");
function watchHeight(fn: () => void) {
  compact.addEventListener("change", fn);
  return () => compact.removeEventListener("change", fn);
}
function Hero() {
  const target = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start start", "end end"],
  });
  const short = useSyncExternalStore(watchHeight, () => compact.matches);
  const reduced = Boolean(useReducedMotion() || short);
  const playhead = useSpring(scrollYProgress, {
    stiffness: 340,
    damping: 36,
    mass: 0.8,
    restDelta: 0.0002,
    restSpeed: 0.001,
  });
  const [chapter, change] = useState(0);
  const current = reduced ? 0 : chapter;
  useMotionValueEvent(playhead, "change", (value) => {
    const next = value < 0.29 ? 0 : value < 0.72 ? 1 : 2;
    if (chapter !== next) change(next);
  });
  // A brief timed reveal keeps the active sentence fully readable even when
  // the visitor stops exactly at a chapter boundary.
  const scene = (index: number) => ({
    inert: current !== index,
    initial: false as const,
    animate: {
      opacity: current === index ? 1 : 0,
      y: current === index ? 0 : index > current ? 16 : -16,
    },
    transition: reduced
      ? { duration: 0 }
      : current === index
        ? { delay: 0.13, duration: 0.38, ease }
        : { duration: 0.13, ease },
  });
  return (
    <>
      <section className="reel" ref={target}>
        <div className="hero">
          <div className="frame">
            <motion.div className="lead" {...scene(0)}>
              <div className="kicker">
                <span />
                Enterprise password governance
              </div>
              <h1>
                Password policy,
                <br />
                <em>under control.</em>
              </h1>
              <p>
                Give security teams one place to test password rules, approve
                changes and enforce them across your applications.
              </p>
              <div className="links">
                <a className="action" href="/console.html#overview">
                  Open Studio <ArrowRight />
                </a>
                <a className="action outline" href="#workflow">
                  See how it works <ArrowDown />
                </a>
              </div>
            </motion.div>
            {!reduced && (
              <>
                <motion.div className="lead scene" {...scene(1)}>
                  <div className="kicker">
                    <span />
                    Independent review
                  </div>
                  <h2>
                    Two people.
                    <br />
                    <em>One decision.</em>
                  </h2>
                  <p>
                    Authors propose a change. Reviewers see exactly what it
                    affects before they approve it. No one signs off on their
                    own work.
                  </p>
                  <div className="links">
                    <a
                      className="action outline"
                      href="/console.html#approvals"
                    >
                      Open approvals <ArrowRight />
                    </a>
                  </div>
                </motion.div>
                <motion.div className="lead scene" {...scene(2)}>
                  <div className="kicker">
                    <span />
                    Policy enforcement
                  </div>
                  <h2>
                    Every decision,
                    <br />
                    <em>explained.</em>
                  </h2>
                  <p>
                    Trace each result back to the exact policy version and rule
                    that produced it. Share one standard across all your
                    services.
                  </p>
                  <div className="links">
                    <a className="action outline" href="#developers">
                      Explore the SDK <ArrowRight />
                    </a>
                  </div>
                </motion.div>
              </>
            )}
            <Lock progress={playhead} still={reduced} />
          </div>
        </div>
      </section>
      <div className="band">
        <div className="frame">
          {(
            [
              [
                ShieldCheck,
                "Policy simulation",
                "Test before release",
                "workflow",
              ],
              [
                GitPullRequest,
                "Independent review",
                "Separate author and reviewer",
                "review",
              ],
              [Server, "Self-hosted", "Keep data in your network", "security"],
              [Braces, "API & SDK", "Integrate with your stack", "developers"],
            ] as const
          ).map(([Icon, label, desc, id]) => (
            <a href={"#" + id} key={label}>
              <Icon strokeWidth={1.45} />
              <div>
                <strong>{label}</strong>
                <small>{desc}</small>
              </div>
            </a>
          ))}
        </div>
      </div>
    </>
  );
}

function Workflow() {
  const [minimum, setMinimum] = useState(15);
  const target = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start center", "end center"],
  });
  const reduced = useReducedMotion();
  const rotate = useTransform(scrollYProgress, [0, 1], [0, 120]);
  const dashboard = (
    <div className="instrument">
      <div className="readout">
        <span>Length rule</span>
        <span>Example</span>
      </div>
      <div className="calibration">
        <motion.svg
          viewBox="-110 -110 220 220"
          aria-hidden="true"
          style={reduced ? {} : { rotate }}
        >
          {Array.from({ length: 120 }, (_, i) => (
            <path
              key={i}
              transform={"rotate(" + i * 3 + ")"}
              d={i % 5 ? "M0 -101V-106" : "M0 -95V-106"}
              stroke={i % 5 ? "#6d6b68" : "#e5e3e0"}
            />
          ))}
        </motion.svg>
        <svg viewBox="-110 -110 220 220" aria-hidden="true">
          <circle r="83" fill="none" stroke="#373532" strokeWidth="6" />
          <motion.circle
            r="83"
            fill="none"
            transform="rotate(-90)"
            stroke="#e3b879"
            strokeWidth="6"
            initial={false}
            animate={{ pathLength: minimum / 24 }}
            transition={{ duration: 0.26, ease }}
          />
        </svg>
        <div>
          <b>{minimum}</b>characters
        </div>
      </div>
      <label htmlFor="limit">Minimum length</label>
      <input
        id="limit"
        type="range"
        min="8"
        max="24"
        value={minimum}
        onChange={(e) => setMinimum(Number(e.target.value))}
      />
      <div className="readout">
        <span>8</span>
        <span>24</span>
      </div>
      <div className="sample" aria-live="polite">
        16-character sample{" "}
        <strong data-pass={minimum <= 16}>
          {minimum <= 16 ? "Meets minimum" : "Too short"}
        </strong>
      </div>
    </div>
  );
  return (
    <section className="frame flow" id="workflow">
      <motion.div {...enter}>
        <div className="kicker">
          <span />
          Policy workflow
        </div>
        <h2>
          From a draft to a <em>decision.</em>
        </h2>
      </motion.div>
      <div className="story" ref={target}>
        <div className="reading">
          <motion.article {...enter}>
            <small>01 / Simulate</small>
            <h3>Test a rule.</h3>
            <p>
              Move the slider to explore the length requirement. In Studio,
              compare proposed rules against your published policy using your
              own inputs.
            </p>
            <a href="/console.html#simulator">
              Try the simulator <ArrowRight />
            </a>
          </motion.article>
          {dashboard}
          <motion.article {...enter} id="review">
            <small>02 / Review</small>
            <h3>Review the changes.</h3>
            <p>
              Explain the change and send it to a separate reviewer. The active
              policy stays in place until the reviewer approves a new version.
            </p>
            <a href="/console.html#approvals">
              View approvals <ArrowRight />
            </a>
          </motion.article>
          <motion.article {...enter}>
            <small>03 / Enforce</small>
            <h3>Read the result.</h3>
            <p>
              Call the gateway from your server. Each response includes a
              decision, reason code and policy version, so your application can
              explain the next step.
            </p>
            <a href="#developers">
              Explore the SDK <ArrowRight />
            </a>
          </motion.article>
        </div>
      </div>
    </section>
  );
}

function Security() {
  const target = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });
  const reduced = useReducedMotion();
  const y = useTransform(scrollYProgress, [0, 1], ["-10%", "10%"]);
  return (
    <section id="security" ref={target}>
      <motion.img
        src="/media/detail.webp"
        loading="lazy"
        width="1536"
        height="1024"
        alt=""
        style={reduced ? {} : { y }}
      />
      <div className="frame">
        <motion.div {...enter}>
          <div className="kicker">
            <span />
            Security & architecture
          </div>
          <h2>
            Inside your <em>infrastructure.</em>
          </h2>
          <p>
            Run the gateway, Rust policy engine and PostgreSQL on your network.
            Keep policy decisions close to the applications that need them.
          </p>
          {(
            [
              [LockKeyhole, "Single sign-on and multi-factor authentication"],
              [Users, "Workspace roles and scoped API credentials"],
              [ScrollText, "Audit history for access and policy changes"],
            ] as const
          ).map(([Icon, label]) => (
            <div className="feature" key={label}>
              <Icon size={20} />
              {label}
            </div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}

interface CodeToken {
  t: "kw" | "str" | "cmt" | "num" | "id" | "p";
  v: string;
}

const codeTabs: { label: string; file: string; tokens: CodeToken[][] }[] = [
  {
    label: "Evaluate",
    file: "evaluate.ts",
    tokens: [
      [
        { t: "kw", v: "import" },
        { t: "p", v: " { " },
        { t: "id", v: "Piicasso" },
        { t: "p", v: " } " },
        { t: "kw", v: "from" },
        { t: "p", v: " " },
        { t: "str", v: "'@piicasso/sdk'" },
      ],
      [],
      [
        { t: "kw", v: "const" },
        { t: "p", v: " client = " },
        { t: "kw", v: "new" },
        { t: "p", v: " " },
        { t: "id", v: "Piicasso" },
        { t: "p", v: "({" },
      ],
      [{ t: "p", v: "  baseUrl: process.env.PIICASSO_URL," }],
      [
        { t: "p", v: "  apiKey: process.env." },
        { t: "id", v: "PIICASSO_API_KEY" },
      ],
      [{ t: "p", v: "})" }],
      [],
      [
        {
          t: "cmt",
          v: "// Server-side evaluation only — never log candidates",
        },
      ],
      [
        { t: "kw", v: "const" },
        { t: "p", v: " result = " },
        { t: "kw", v: "await" },
        { t: "p", v: " client." },
        { t: "id", v: "evaluate" },
        { t: "p", v: "(candidate)" },
      ],
      [
        { t: "kw", v: "const" },
        { t: "p", v: " { decision, code, version } = result" },
      ],
    ],
  },
  {
    label: "Propose",
    file: "propose.ts",
    tokens: [
      [
        { t: "kw", v: "const" },
        { t: "p", v: " { revisions } = " },
        { t: "kw", v: "await" },
        { t: "p", v: " author." },
        { t: "id", v: "policies" },
        { t: "p", v: "()" },
      ],
      [
        { t: "kw", v: "const" },
        { t: "p", v: " current = revisions[" },
        { t: "num", v: "0" },
        { t: "p", v: "]" },
      ],
      [],
      [{ t: "cmt", v: "// Active rules stay untouched until reviewed" }],
      [
        { t: "kw", v: "const" },
        { t: "p", v: " request = " },
        { t: "kw", v: "await" },
        { t: "p", v: " author." },
        { t: "id", v: "propose" },
        { t: "p", v: "(" },
      ],
      [{ t: "p", v: "  current.version," }],
      [{ t: "p", v: "  revisedConfig," }],
      [
        { t: "p", v: "  " },
        { t: "str", v: "'Update the organization terms'" },
      ],
      [{ t: "p", v: ")" }],
    ],
  },
  {
    label: "Approve",
    file: "approve.ts",
    tokens: [
      [
        { t: "kw", v: "const" },
        { t: "p", v: " queue = " },
        { t: "kw", v: "await" },
        { t: "p", v: " reviewer." },
        { t: "id", v: "changes" },
        { t: "p", v: "({" },
      ],
      [
        { t: "p", v: "  status: " },
        { t: "str", v: "'pending'" },
      ],
      [{ t: "p", v: "})" }],
      [],
      [{ t: "cmt", v: "// Separate credential — author cannot self-approve" }],
      [
        { t: "kw", v: "await" },
        { t: "p", v: " reviewer." },
        { t: "id", v: "approve" },
        { t: "p", v: "(reviewedId, decisionNote)" },
      ],
    ],
  },
];

const rawSamples = codeTabs.map((tab) =>
  tab.tokens.map((line) => line.map((tk) => tk.v).join("")).join("\n"),
);

function Developers() {
  const [tab, setTab] = useState(0);
  const [copied, copy] = useState("");
  const current = codeTabs[tab];
  return (
    <motion.section {...enter} className="frame integration" id="developers">
      <div>
        <div className="kicker">
          <span />
          Developers
        </div>
        <h2>
          One policy.
          <br />
          <em>One API.</em>
        </h2>
        <p>
          Use the JavaScript SDK from your backend. Give each service only the
          permissions it needs and keep credentials out of browser code.
        </p>
        <div className="links">
          <a className="action" href="/console.html#sdk">
            SDK guide <ArrowRight />
          </a>
          <a href="/openapi.yaml">
            OpenAPI spec <ArrowUpRight />
          </a>
        </div>
      </div>
      <div className="codebox">
        <div>
          {codeTabs.map(({ label }, i) => (
            <button
              key={label}
              aria-pressed={tab === i}
              onClick={() => {
                setTab(i);
                copy("");
              }}
            >
              {label}
            </button>
          ))}
          <button
            aria-label="Copy example"
            title="Copy example"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(rawSamples[tab]);
                copy("Copied");
              } catch {
                copy("Select code to copy");
              }
            }}
          >
            {copied === "Copied" ? <Check /> : <Copy />}
          </button>
        </div>
        <AnimatePresence mode="wait">
          <motion.pre
            key={tab}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            tabIndex={0}
          >
            <code>
              {current.tokens.map((line, i) => (
                <span key={i}>
                  {line.map(({ t, v }, j) => (
                    <span key={j} className={"tok-" + t}>
                      {v}
                    </span>
                  ))}
                  {"\n"}
                </span>
              ))}
            </code>
          </motion.pre>
        </AnimatePresence>
        <small aria-live="polite">{copied || current.file}</small>
      </div>
    </motion.section>
  );
}
const stop = startHealthChecks();
if (import.meta.hot) import.meta.hot.dispose(stop);

function Landing() {
  const health = useGatewayHealth();
  return (
    <MotionConfig reducedMotion="user">
      <div className="site">
        <Header />
        <main>
          <Hero />
          <Workflow />
          <Security />
          <Developers />
        </main>
        <footer>
          <div className="frame">
            <Brand />
            <a href="/console.html#overview">Studio</a>
            <a href="/console.html#approvals">Approvals</a>
            <a href="/console.html#workspace">Workspace</a>
            <a href="/healthz">
              Gateway · {health} <ArrowUpRight />
            </a>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
createRoot(document.getElementById("root")!).render(<Landing />);
