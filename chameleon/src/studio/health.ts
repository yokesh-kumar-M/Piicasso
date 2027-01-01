import { useSyncExternalStore } from "react";

const interval = 15 * 60 * 1000;
const listeners = new Set<() => void>();
let status: "Checking" | "Available" | "Unreachable" = "Checking";
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const useGatewayHealth = () =>
  useSyncExternalStore(subscribe, () => status);

// Readiness is public. Never forward a session or extend its expiry.
export function startHealthChecks() {
  let last = -Infinity;
  let active: AbortController | undefined;
  let timer: number;
  async function check() {
    if (active) return;
    window.clearTimeout(timer);
    const controller = new AbortController();
    active = controller;
    last = Date.now();
    timer = window.setTimeout(check, interval);
    const timeout = window.setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch("/healthz", {
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      const data = response.ok ? await response.json() : null;
      if (active === controller)
        status =
          data?.service === "piicasso" &&
          typeof data.gateway === "string" &&
          !!data.gateway &&
          data.version === data.gateway
            ? "Available"
            : "Unreachable";
    } catch {
      if (active === controller) status = "Unreachable";
    } finally {
      window.clearTimeout(timeout);
      if (active === controller) {
        active = undefined;
        listeners.forEach((fn) => fn());
      }
    }
  }
  function resume() {
    if (document.visibilityState === "visible" && Date.now() - last >= interval)
      void check();
  }
  void check();
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("online", resume);
  return () => {
    window.clearTimeout(timer);
    active?.abort();
    active = undefined;
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("online", resume);
  };
}
