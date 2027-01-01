import { createServer } from "node:http";
import { valid } from "../sdk/policy.js";

const examples = [
  ["Multiword phrase", "blueberry river copper stone"],
  ["Sample blocklist entry", "sample list entry"],
  ["Company reference", "orchid studio lake trail"],
  ["Short phrase", "small tree"],
  ["Fifteen characters", "calm river hill"],
  ["Company in a sentence", "I walk past Orchid each day"],
  ["Extended phrase", "sunlit gardens beside the old mill"],
  ["Accented text", "fenêtre ouverte sur la mer"],
  ["Short numeric sample", "12345678"],
  ["Mixed writing systems", "星空の下で blue lanterns"],
  ["Second list entry", "another sample entry"],
  ["Long company phrase", "a narrow footpath beyond Orchid gardens"],
];
const common = new Set([
  "sample list entry",
  "another sample entry",
  "12345678",
]);
function evaluate(policy) {
  return {
    policy,
    results: examples.map(([label, value]) => {
      const length = [...value.normalize("NFC")].length;
      if (length < policy.minimum)
        return {
          label,
          decision: "Block",
          reason: length + " characters · requires " + policy.minimum,
        };
      if (policy.common && common.has(value))
        return {
          label,
          decision: "Block",
          reason: "Exact sample blocklist match",
        };
      if (policy.organization && value.toLowerCase().includes("orchid"))
        return {
          label,
          decision: "Review",
          reason: "Contains the sample company name",
        };
      return {
        label,
        decision: "Allow",
        reason: length + " characters · passes enabled checks",
      };
    }),
  };
}
export function createApi() {
  return createServer(async (req, res) => {
    function send(status, data) {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(data));
    }
    if (req.url !== "/v1/simulations")
      return send(404, { error: "Unknown route" });
    if (req.method !== "POST") return send(405, { error: "POST required" });
    if (req.headers["content-type"]?.split(";")[0] !== "application/json")
      return send(415, { error: "Expected JSON" });
    try {
      let body = "";
      for await (const chunk of req) {
        if (body.length + chunk.length > 1024)
          return send(413, { error: "Request too large" });
        body += chunk;
      }
      const policy = JSON.parse(body);
      if (!valid(policy))
        return send(422, { error: "Invalid policy settings" });
      send(200, evaluate(policy));
    } catch {
      send(400, { error: "Malformed request" });
    }
  });
}
if (import.meta.main)
  createApi().listen(8787, "127.0.0.1", () =>
    console.log("Local simulation API on 8787"),
  );
