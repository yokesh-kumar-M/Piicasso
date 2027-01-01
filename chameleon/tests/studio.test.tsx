// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Overview, RunHistory, type Run } from "../src/studio/StudioPanels";
import Live from "../src/studio/Live";

const fixture = vi.hoisted(() => ({
  active: { role: "owner" },
  client: {
    policies: vi.fn(async () => ({
      source: "starter",
      blocklistSize: 64,
      revisions: [
        {
          version: 4,
          created: 1782000000,
          config: {
            policy: { minimum: 15, common: true, organization: true },
            terms: ["Sample"],
          },
        },
      ],
    })),
    propose: vi.fn(),
    changes: vi.fn(async () => ({
      active: 4,
      pending: 2,
      items: [],
      next: null,
    })),
    audit: vi.fn(async () => ({
      items: [{ id: 1, event: "api_key.created", at: 1782000000000 }],
      next: null,
    })),
  },
}));
vi.mock("../src/studio/AccountContext", () => ({ useAccount: () => fixture }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("Draft edits leave the published version intact and can be discarded", async () => {
  fixture.active.role = "owner";
  render(<Live reviews={() => {}} />);
  const field = (await screen.findByLabelText(
    "Minimum password length",
  )) as HTMLInputElement;
  fireEvent.change(field, { target: { value: "18" } });
  expect(screen.getByText("15 characters")).toBeTruthy();
  expect(screen.getByText("Live → draft")).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Submit for review" })
      .matches(":disabled"),
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
  expect(field.value).toBe("15");
  expect(screen.queryByText("Live → draft")).toBeNull();
  expect(fixture.client.propose).not.toHaveBeenCalled();
});
test("Viewers can reach approvals without editing rules or testing candidates", async () => {
  fixture.active.role = "viewer";
  const reviews = vi.fn();
  render(<Live reviews={reviews} />);
  expect(
    (await screen.findByLabelText("Minimum password length")).matches(
      ":disabled",
    ),
  ).toBe(true);
  expect(screen.queryByLabelText("Sample password")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View approvals" }));
  expect(reviews).toHaveBeenCalledOnce();
});

test.each([
  ["owner", "workspace"],
  ["viewer", "personal"],
])("Overview scopes activity for %s", async (role, scope) => {
  fixture.active.role = role;
  render(<Overview simulationError="" />);
  expect(await screen.findByText("v4")).toBeTruthy();
  expect(screen.getByText("API key created")).toBeTruthy();
  expect(fixture.client.audit).toHaveBeenCalledWith(scope);
  expect(fixture.client.changes).toHaveBeenCalledWith({ status: "pending" });
  expect(
    screen.getByRole("link", { name: /Pending review/ }).getAttribute("href"),
  ).toBe("#approvals");
});
test("Overview keeps the last consistent snapshot if a publication races a refresh", async () => {
  fixture.active.role = "owner";
  render(<Overview simulationError="" />);
  await screen.findByText("v4");
  fixture.client.changes.mockResolvedValueOnce({
    active: 5,
    pending: 0,
    items: [],
    next: null,
  });
  fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "previous snapshot",
  );
  expect(screen.getByText("v4")).toBeTruthy();
  expect(screen.queryByText("No requests waiting")).toBeNull();
});
test("The length meter counts normalized characters against the published minimum", async () => {
  fixture.active.role = "owner";
  render(<Live reviews={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Minimum password length"), {
    target: { value: "18" },
  });
  fireEvent.change(screen.getByLabelText("Sample password"), {
    target: { value: "e\u0301\u{1F512}" },
  });
  expect(screen.getByText("2 / 15")).toBeTruthy();
});
test("History shows changed decisions and reuses the selected rules", () => {
  const reuse = vi.fn();
  const baseline: Run = {
    version: 1,
    id: 1,
    time: "10:11",
    policy: { minimum: 15, common: true, organization: true },
    results: [
      {
        label: "Fifteen characters",
        live: "Allow",
        decision: "Allow",
        reason: "Meets minimum",
      },
    ],
  };
  const current: Run = {
    version: 1,
    id: 2,
    time: "10:12",
    policy: { ...baseline.policy, minimum: 16 },
    results: [
      { ...baseline.results[0], decision: "Block", reason: "Too short" },
    ],
  };
  render(
    <RunHistory
      runs={[current, baseline]}
      reuse={reuse}
      busy={false}
      error=""
    />,
  );
  expect(screen.getByText("Fifteen characters")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Run 01/ }));
  expect(screen.queryByText("Fifteen characters")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reuse these rules" }));
  expect(reuse).toHaveBeenCalledWith(baseline.policy);
});

test("Returning to Live policy restores draft fields without retaining the sample password", async () => {
  fixture.active.role = "owner";
  const memory = { current: null };
  const editor = <Live memory={memory} reviews={() => {}} />;
  const first = render(editor);
  fireEvent.change(await screen.findByLabelText("Minimum password length"), {
    target: { value: "18" },
  });
  fireEvent.change(screen.getByLabelText("Reason for change"), {
    target: { value: "Update company standard" },
  });
  fireEvent.change(screen.getByLabelText("Sample password"), {
    target: { value: "example-only" },
  });
  first.unmount();
  expect(JSON.stringify(memory)).not.toContain("example-only");
  render(editor);
  expect(
    (await screen.findByLabelText<HTMLInputElement>("Minimum password length"))
      .value,
  ).toBe("18");
  expect(
    screen.getByLabelText<HTMLInputElement>("Reason for change").value,
  ).toBe("Update company standard");
  expect(screen.getByLabelText<HTMLInputElement>("Sample password").value).toBe(
    "",
  );
  fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
  expect(memory.current).toBeNull();
});
