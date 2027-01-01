// @vitest-environment jsdom
import { expect, test } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { browser } from "./landing-browser";
test("The scroll film and static fallback share one poster, without overlapping locks", async () => {
  browser(false);
  await import("../src/studio/Landing");
  await screen.findByRole("slider", { name: "Minimum length" });
  const film = document.querySelector("video");
  expect(film?.getAttribute("poster")).toBe("/media/dial.webp");
  expect(document.querySelectorAll(".object .dial")).toHaveLength(1);
  fireEvent.error(film!);
  expect(document.querySelector("video")).toBeNull();
  expect(document.querySelector(".object img")?.getAttribute("src")).toBe(
    "/media/dial.webp",
  );
});
