// @vitest-environment jsdom
import { expect, test } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { browser } from "./landing-browser";
test("Reduced motion skips the film and keeps the interactive rule and SDK examples available", async () => {
  browser(true);
  await import("../src/studio/Landing");
  const limit = await screen.findByRole("slider", { name: "Minimum length" });
  expect(document.querySelector("video")).toBeNull();
  expect(screen.getByText("Meets minimum")).toBeTruthy();
  fireEvent.change(limit, { target: { value: "21" } });
  expect(screen.getByText("Too short")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(screen.getByText("approve.ts")).toBeTruthy();
});
