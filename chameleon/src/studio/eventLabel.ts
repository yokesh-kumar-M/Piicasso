const labels: Record<string, string> = {
  create: "Workspace created",
  switch: "Workspace switched",
  join: "Workspace joined",
  "member viewer": "Viewer role assigned",
  "member author": "Author role assigned",
  "member reviewer": "Reviewer role assigned",
  "member remove": "Member removed",
  "key issued": "API key issued",
  "key revoked": "API key revoked",
};
export const eventLabel = (event: string) =>
  labels[event] ??
  event
    .replace(/[_.-]+/g, " ")
    .replace(/^./, (letter) => letter.toUpperCase())
    .replace(/\b(api|mfa|sso|totp|oidc)\b/gi, (term) => term.toUpperCase());

export const actorLabel = (
  uid: string,
  members: ReadonlyMap<string, string>,
  me: string,
) => {
  if (uid === "system" || !uid) return "System";
  if (uid === me) return "You";
  return members.get(uid) ?? "Member " + uid.slice(0, 8);
};
export const termCount = (n: number) => n + (n === 1 ? " term" : " terms");
