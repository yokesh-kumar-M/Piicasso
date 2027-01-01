# PIIcasso SDK 0.5

Install the archive in a Node.js 24.2+ ESM project with `npm install ./piicasso-sdk-0.5.0.tgz`. TypeScript declarations are included.

## Service keys

The shared admin, reviewer and evaluation files no longer authenticate requests. In Studio, sign in and select the workspace menu in the header. Issue an evaluation key for a password-change service or a policy key for governance. Save the displayed value immediately in your server's secret store. Each key belongs to one member and workspace, expires in 30 days, and is invalidated by revocation, removal or a role change. Never embed a key in a frontend.

## Evaluate on your server

```js
import { Piicasso, PiicassoError } from '@piicasso/sdk'
const client = new Piicasso({
  baseUrl: 'http://127.0.0.1:8790',
  apiKey: process.env.PIICASSO_API_KEY,
  timeoutMs: 5000
})
export async function check(candidate) {
  try {
    const result = await client.evaluate(candidate)
    return { allowed: result.decision === 'Allow', ...result }
  } catch (error) {
    if (!(error instanceof PiicassoError)) throw error
    return { allowed: false, status: error.status, decision: 'Unavailable' }
  }
}
```

Supply the candidate in memory and exclude it from logs and tracing. Review requires a separate decision. Status 0 indicates a local or transport error. HTTP 401 means authentication failed, 403 means insufficient workspace access, 409 means stale or duplicate state and 429 means rate limiting. No automatic retries.

## Governance

Use independent policy keys for the author and the reviewer on separate trusted hosts. The optional workspace argument pins requests to the expected workspace ID. It cannot expand key access.

```js
const author = new Piicasso({ apiKey: process.env.AUTHOR_KEY })
const { revisions: [active] } = await author.policies()
const request = await author.propose(active.version, {
  policy: { minimum: 16, common: true, organization: true },
  terms: ['Example Industries']
}, 'Apply the reviewed organization terms')
```

In the reviewer application call `reviewer.changes({status:'pending'})`, inspect before and proposed, then call `reviewer.approve(reviewedId, comment)` or `reviewer.reject(reviewedId, comment)`. Only the original proposer can withdraw. Approval immediately activates a new version and supersedes other pending changes. Use changes({before: page.next}) for older pages, preserving any filters. Never include credentials in terms or notes.

## Same-origin browser sessions

For an application serving the gateway on its own origin, use the browser cookie flow. Server-side fetch does not maintain cookies. Start single sign-on using a full-page navigation to /v1/auth/sso when session().sso is true.

```js
const accounts = new Piicasso({baseUrl: location.origin})
const pending = await accounts.login(username, password)
// signup returns the same challenge shape. For initial enrollment display
// pending.qr locally as an image and offer pending.secret for manual entry.
const session = await accounts.verify(pending.challenge, authenticatorCode)
// Present session.recoveryCodes once on enrollment. Never log the response.
if (session.active) {
  const workspace = new Piicasso({baseUrl: location.origin, workspace: session.active.id})
  const access = await workspace.access()
  if (session.active.role === "owner") {
    const page = await workspace.audit("workspace")
    if (page.next) await workspace.audit("workspace", page.next)
  }
}
```

The 0.5 login and signup return values break compatibility with 0.4. Only verification establishes a local session. Challenges expire after five minutes and allow five attempts. Use a new code each time.

- Call `accounts.recover(username, newPassword, recoveryCode, authenticatorCode)` to reset the password. Sign in again with a fresh authenticator code.
- Call `accounts.replaceAuthenticator(username, password, recoveryCode)` to start pairing a replacement. Verify the returned challenge as above.
- Both recovery paths revoke sessions, API keys and unredeemed invitations to workspaces the user owns.
- Call `accounts.rotateRecoveryCodes(authenticatorCode)` to invalidate all old codes and display the replacement set once.
- Call `accounts.audit("personal")` for the signed-in account. Owner-only workspace history excludes private authentication events. Each page contains up to 50 entries. Cursor IDs are opaque strings.

Recreate the bound client on every workspace switch. Members can issueKey(name, scope) and revokeKey(id). Owners can invite(role), cancelInvites() and setMember(uid, role), including the remove action. Logout ends the current browser session. simulate(policy) runs the independent 12-case suite.


### Authenticated policy preview

A workspace-bound browser client can call `preview(expectedVersion, policy, candidates)` as an owner or author. Supply the active revision number, proposed rules and 1–12 non-secret values, each up to 4096 UTF-8 bytes and within the 32 KiB request limit. Rust uses the published organization terms and configured blocklist for both decisions. A stale revision returns HTTP 409. Reload the policy before retrying.

The report contains the revision, proposed rules and numbered decisions. Each row gives the live decision, preview decision and explanation. The service does not persist the inputs. Studio uses this endpoint exclusively for simulations. The separate `simulate(policy)` API remains available for legacy example clients.
