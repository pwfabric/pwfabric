---
status: draft
formatVersion: "1.0"
---

# The session protocol

When an app declares that visitors must sign in, or offers sign-in at all, the
runner and a **session server** speak this protocol. There are two doors, and
the app's declaration picks one: an **external issuer** the app names (OpenID
Connect with PKCE, in the browser), or the **app door** — a session server that
signs visitors in by password or by a provider, and hands back an opaque
session token. This document specifies what the runner expects to be told, the
requests it makes, where it keeps the session, how it signs out, and how the
credential reaches receipts and data.

Schema: [`schemas/session-protocol.schema.json`](schemas/session-protocol.schema.json)
(the session server's answers; hand-written). The addresses document is
[`schemas/envelope.auth.schema.json`](schemas/envelope.auth.schema.json).

**Why draft.** The provider half of the app door moved from the browser to
the app's own origin recently (§4.2), and the server side of the app door
(§8) is restated from one implementation. The status moves to stable when a
second session server implements §4 and §8.

## 1. A visitor is not a host user

A signed-in visitor is a **principal of one app**, identified by
`(app, issuer, subject)`. A session server MUST NOT accept a visitor's token as
a credential of anything else, and signing into one app MUST NOT sign the
visitor into another. A password visitor and a provider visitor with the same
e-mail address are different principals.

## 2. `auth.json`

The envelope's `auth.json` carries **addresses**, never secrets. It is present
only when the app has a way in.

| Member | Door | Meaning |
|---|---|---|
| `provider` | both | `oauth2-pkce` for an external issuer. For the app door a publisher writes `password` when the door takes a password (with or without provider buttons) and `platform` when it offers provider buttons only. A runner treats any value other than `oauth2-pkce` as the app door and reads the members below, not the value. |
| `issuer`, `clientId`, `scopes` | issuer | The issuer (its `iss`, and the OIDC discovery base), the public client id, the scopes to ask for. REQUIRED for `oauth2-pkce`. A publisher appends `offline_access` to the declared scopes when they lack it (§3.3). |
| `methods` | app door | The declared `methods` of the identity (`password` when it takes one) followed by the ids of the declared providers. Informative: the runner decides what to draw from `loginUrl` and `providers`. |
| `authorizeUrl`, `tokenUrl` | issuer | Stated endpoints; when both are present the runner skips discovery. |
| `audience` | issuer | The audience the issuer's tokens for the app's own API carry (e.g. `api://<clientId>`). A session server checks it (§8); it does not name a scope. |
| `doorScope` | issuer | The scope the door token is asked for (§3.4). Absent: the app has no door token. |
| `resource` | issuer | The app's own resource indicator ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)): sent as `resource=` on the authorize, code and refresh requests (§3.2, §3.3), and the resource the session's access token is for. |
| `refresh` | issuer | `false`: the runner does not add `offline_access` to the scopes (§3.3). Absent or `true`: it does. |
| `endSession` | issuer | `true`, or the address of the issuer's end-session endpoint: signing out also ends the session at the issuer (§3.5; since engine 5.3.1). Absent or `false`: it does not. |
| `loginUrl`, `registerUrl`, `logoutUrl`, `sessionUrl` | app door | The session server's addresses. `registerUrl` only when the door takes new accounts (`registration` `open` or `invite`). |
| `registration` | app door | Who may make an account: `open`, `invite` or `closed` — the app's declaration, or its default, resolved by the publisher ([definitions](definitions.md#authjson)). A runner offers to sign up only when it is `open`; absent reads `closed`. |
| `providers` | app door | `{ method, label?, labelKey? }[]` — the provider buttons, in the order the app declared them. `method` is the declared provider's `id` ([definitions](definitions.md#authjson)); `label` and `labelKey` word the button (`labelKey`, the app's own message, wins). Names only: no client id, address or secret reaches the envelope. A sign-in at a provider the app does not declare as one is an external issuer (§3), not a provider button. |
| `startUrl`, `gatewaySessionUrl`, `gatewayLogoutUrl` | app door | The app origin's sign-in addresses. Defaults `/_auth/start`, `/_auth/session`, `/_auth/logout`. |
| `apiBase` | both | Optional. The app's own API base: the address its own records are served under (`<apiBase>/records/…`). A `rest` source under it carries the visitor's token (§7). See below. |

The runner never constructs a host name; every request in this document goes
to an address it was handed or to its own origin.

The **app's own API base** is how the runner recognises its own data requests
(§7). It is `apiBase` when `auth.json` states it as a non-empty string
(trailing `/` removed; a value that is empty once they are removed counts as
absent). Otherwise it is derived from the first of these members, taken in this
order, that is a string which ends in the route given once everything from its
first `?` or `#` on, and then any trailing `/`, is removed:

| Member | Route |
|---|---|
| `loginUrl` | `/login` |
| `registerUrl` | `/register` |
| `sessionUrl` | `/session` |
| `logoutUrl` | `/logout` |
| `startUrl` | `/_auth/start` |
| `gatewaySessionUrl` | `/_auth/session` |
| `gatewayLogoutUrl` | `/_auth/logout` |

The base is that shortened string with the route cut off its end
(`https://api.example.com/apps/a/login?x=1` gives
`https://api.example.com/apps/a`). A member whose
remainder would be empty (`/_auth/start` on the app's own origin) gives no
base, and the next one is tried. When none gives one, the app has no own
base — which includes every external-issuer app that does not state `apiBase`
(§9). A publisher whose doors do not sit under the app's API (a provider
gateway on the app's own origin, an external issuer) SHOULD state `apiBase`.

A publisher writes `auth.json` only when there is a way in: an issuer, a
password door it can address, or at least one provider button. An app that
declares an identity with none of these ships **no** `auth.json` (§5), and
says so in `project.json`: `identity.door: false`
([envelope §2](envelope.md#2-projectjson)). A runner asks for `auth.json`
only when `project.json` declares an identity whose `door` is not `false` —
so neither an app without sign-in nor one without a door costs a 404.

## 3. Door A — external issuer (PKCE)

Used when `provider` is `oauth2-pkce` and `issuer` and `clientId` are present.

Door A is how an app signs its visitors in at **any** identity provider that
speaks OpenID Connect: the issuer is named by address, and the format names no
provider. The app door offers `password` as its one built-in method, and
third-party sign-ins as declared **providers** (§4.2,
[definitions](definitions.md#authjson)); a sign-in that is the app's only door,
at an organisation's directory or an identity service, is an external issuer.
An issuer that serves several tenants carries the tenant in its address, never
in a separate member. Every address of the issuer that receives a code or a
token is `https` (§7).

When the app's `auth.json` declares `topology: "external"`, a publisher writes
this envelope `auth.json` from the declaration: `provider: "oauth2-pkce"`,
`issuer`, `clientId` and `scopes` (with `offline_access` added unless
`issuer.refresh` is `false`), and, when the declaration states them,
`authorizeUrl`, `tokenUrl`, `audience`, `doorScope`, `resource`, `endSession`
and `apiBase`.
An app of that topology never ships an envelope that says it has no door. The
reference build (`pwf build`) does this, so the sign-in button works on a
static host.

### 3.1 Endpoints

If `authorizeUrl` or `tokenUrl` is missing, the runner fetches
`GET <issuer without trailing slash>/.well-known/openid-configuration` and
reads `authorization_endpoint` and `token_endpoint`; both MUST be present.
Each endpoint `auth.json` states is used as stated, also when the other is
missing (since engine 5.2.0): an `authorizeUrl` carries what the app asks of the
issuer (`?prompt=login`), which the issuer's own document does not say.
Discovery is cached per issuer; a failed discovery is not.

### 3.2 Sign-in

1. The runner makes a verifier (32 random bytes, hex), a state (32 hex
   characters) and the challenge `base64url(SHA-256(verifier))`.
2. It stores `{ state, verifier, redirectUri, returnTo }` in
   `sessionStorage["pwapp_pkce_pending:<k>"]` and navigates to `authorizeUrl`
   with `response_type=code`, `client_id`, `redirect_uri`, `scope`
   (space-joined), `state`, `nonce`, `code_challenge`,
   `code_challenge_method=S256`, `resource` when `auth.json` declares one
   (§3.6), and, since engine 5.1.0, `ui_locales` (OpenID Connect Core §3.1.2.1) with the locale the
   page is drawn in when the visitor starts: the locale its address names in
   an app with `locales`, else the app's own `locale`. An app that declares
   neither sends none. Query parameters the authorize address already has are
   kept, its own `ui_locales` among them.
3. `redirect_uri` is the **app base**: origin plus the router's base (the
   shell's path under hash routing, the `<base href>` under path routing). One
   registered redirect URI per app. `returnTo` is the path, query and fragment
   the visitor started from.
4. On load with `?code&state`, the runner takes the pending record (removing
   it whether or not it matches). On a match it posts to `tokenUrl`
   (form-encoded) `grant_type=authorization_code`, `code`, `redirect_uri`,
   `client_id`, `code_verifier`, and `resource` when `auth.json` declares one,
   then restores `returnTo`. The runner MUST refuse an ID token that does not
   carry the `nonce` it sent. A state with no matching record, or a failed
   exchange, is shown to the visitor as an error.
   The sign-in takes the place of the one before in this tab **before** the
   request is sent. A runner MUST drop the answer, without an error, when the
   person has signed out or another sign-in has begun in this tab meanwhile.

`<k>` is FNV-1a over `issuer|clientId|<scopes sorted, space-joined>`, in base
36, so two apps on one origin never share a token.

### 3.3 Tokens and refresh

The token response is read as `{ access_token, refresh_token?, id_token?,
expires_in, scope? }`. The access token is kept in memory only; the refresh
token in `sessionStorage["pwapp_pkce_rt:<k>"]`. The visitor's profile is
decoded (not verified) from the ID token, else the access token: `sub`, `name`,
`email` (or `preferred_username`), `roles`.

A refresh token exists only when the issuer was asked for `offline_access`.
Because both refresh and the door token (§3.4) depend on it, a publisher
appends `offline_access` to the declared scopes — unless `auth.json` states
`refresh: false`, which says the issuer needs no such scope and the app wants
no refresh token — and a runner sends the scopes as given.

On load, a stored refresh token triggers one refresh
(`grant_type=refresh_token`, `refresh_token`, `client_id`) before the first
page: the access token is never stored, so each full load asks for one. A token
is reused while it has more than 30 seconds left; a refresh answer without a new
refresh token keeps the old one.

**A refusal and a failure are not the same** (since engine 5.2.0). An issuer
that refuses the refresh token (a `4xx` other than `408` and `429`) ends the
sign-in: the runner removes the token, on load after the silent sign-in below,
and in the middle of a visit in place. An issuer that cannot be reached (a
network error, no answer, a `5xx`, `408`, `429`) refuses nothing: the token is
kept, the page is drawn without a session and reports `bridge.issuerUnreachable`,
and the runner tries again on the next load or when the browser is online again.

A runner SHOULD NOT give a token request up early: an issuer that rotates has
used the token up before its answer arrives. The reference draws the page after
ten seconds, whatever it still waits for (the issuer, another tab's turn), takes
an answer that comes later into the drawn page, and gives up after thirty. The
code exchange of a sign-in is held to the same.

**One sign-in in several tabs.** A duplicated tab starts with a copy of
`sessionStorage`, so several tabs can hold one refresh token, and an issuer that
rotates refuses the second use of it. A runner MUST redeem one at a time in all
tabs of the app (a Web Lock where the browser has them), tell the other tabs of
a rotation, and MUST NOT send a token it can know to be used. The reference
keeps, beside the refresh token,
`sessionStorage["pwapp_pkce_signin:<k>"]` = `{ id, turn, mark?, outs?, who? }`: a
random id, the number of rotations, the random mark of the sign-out note when the
sign-in began and how often the person had signed out of the app by then, and a
salted digest of the ID token's `sub`. Two notes are in
`localStorage`, because a tab that loads later has to find them when the tab that
wrote them is gone: `pwapp_pkce_turns:<k>` (the rotation count of the last 20
sign-ins, under a 32-bit digest of their id) and `pwapp_pkce_out:<k>` (its
mark, how often the person signed out, and of which sign-ins last). They hold no token and
nothing about the person. A tab whose count is behind asks the others for the
new token over the app's `BroadcastChannel` for at most one second. Only a tab
that is not behind itself answers, an answer below the noted count is ignored,
and nothing is sent when no good one comes.

The sign-out note is a count, so a clock changes nothing. It has the length of a
full note from the sign-in on, so a storage that fills up later still takes it.
One that cannot be written is removed. A page that starts, or comes out of the
back/forward cache, with a sign-in that began with a note and finds none, or one
with another mark, or one that counts 20 sign-outs or more since, is signed out:
in doubt, signed out. In the middle of a visit
only a note that names the sign-in ends it. When the app has emptied
`localStorage`, a page with a live session writes the note back, with its mark
and every sign-out the page has heard of; one that cannot hear the other tabs
MUST NOT. A renewal whose ID token is about
another person than the session's is refused and ends the session.

No token is ever written to `localStorage`. An ID token is kept in memory only,
also when it is kept for §3.5. A browser without locks, a channel
or `localStorage` only loses the knowledge they give.

**One silent sign-in.** A page that is left while its refresh is under way loses
the token the issuer has just issued, and the next page holds a used one. When
the refresh on load is refused with `invalid_grant`, the runner MAY make **one**
full redirect to `authorizeUrl` with `prompt=none` (OpenID Connect Core
§3.1.2.1), as in §3.2 with the page's path, query and fragment as `returnTo`,
before it draws the visitor as signed out. It MUST NOT:

- when the app's `authorizeUrl` has a `prompt` or a `max_age` of its own, in any
  letter case, or a request object (`request`, `request_uri`) that may hold one.
  That is the app's decision (`prompt=login`: a shared computer never opens the last
  person's account); a runner never replaces it, takes it out or adds to it, for
  any request;
- in the middle of a visit: a redirect loses what is typed;
- when the person signed out of the app in any tab since they signed in, or the
  browser keeps no note of it;
- when it does not know who was signed in, or the scopes have no `openid`;
- on a loopback address, or inside a frame.

Any answer but a code (`login_required`, `interaction_required`,
`consent_required`, `account_selection_required`, `invalid_request`), or none
within ten seconds, is the signed-out page at the address the visitor was on,
with no error shown and no second try until they sign in themselves. A code that
brings back another person than the one who was signed in is refused. The sign-in
goes on under its `id`, one rotation further, and the other tabs that share it
get its new token: a sign-out in any of them still ends all. An issuer that does
not know `prompt=none` shows its own sign-in page instead.

A host that embeds the app MAY provide `window.__pwfabric_getToken(resource)`; the
runner asks it first and skips PKCE for data tokens when it answers. The runner
calls it with the resource the caller asked for (§3.6), else the app's own
`resource` from `auth.json`, else **`undefined`**: the argument is optional, and
a host MUST accept a call with none. A host that serves tokens for one
resource only answers `undefined` for the others, and the runner then goes on
as if no host provided the seam. The format fixes no resource a host must know.

### 3.4 The door token

An issuer's access token names the APIs the app reads (its audience is the
data API), so it is not a credential for the app's own session server. When
`doorScope` is set, the runner redeems the refresh token for that scope
(`grant_type=refresh_token`, `scope`) on first need and presents **that**
token to the session server (§7). The scope is stated, never derived: a
runner MUST NOT build one from `audience` (earlier drafts asked for
`<audience>/.default`), and an app whose `auth.json` has no `doorScope` has no
door token. The scope MUST NOT be sent on the authorize request.

### 3.5 Sign-out

The runner forgets the refresh token, every access token and the door token, in
this tab and, since engine 5.2.0, in every tab that shares the sign-in (§3.3), a
tab that loads later included, and a page that comes back out of the browser's
back/forward cache. A sign-in of its own in another window stays. Rows a page
keeps of the person's data ([envelope §4](envelope.md#4-per-page)) go with the
session: a runner MUST NOT show them to the next person, nor to nobody, also when
it learns of the sign-out only at its next page, and an answer still on its way
MUST NOT bring them back. The same holds for what the runner read of the app's own
files (pages, the layout, words, a library's copy) while that person was here: a
host may answer each person differently, so the runner asks again. A renewed token
is the same person: nothing is cleared and nothing is drawn anew. Two people whose
tokens name nobody are told apart by their sign-in.

A runner SHOULD revoke the refresh token ([RFC 7009](https://www.rfc-editor.org/rfc/rfc7009))
when the discovery document it read for its endpoints (§3.1) names a
`revocation_endpoint` that §7 allows: `token`, `token_type_hint=refresh_token` and
`client_id`, posted without waiting for the answer. It ends no session at the issuer.

Without `endSession` the runner does not call the issuer's end-session
endpoint, and the issuer may let the next sign-in pass without a question.

**At the issuer too** (since engine 5.3.1). When `auth.json` states
`endSession`, the runner, after the sign-out above and once for it, navigates
the tab the person signed out in to the issuer's end-session endpoint
([OpenID Connect RP-Initiated Logout 1.0](https://openid.net/specs/openid-connect-rpinitiated-1_0.html)):
the stated address, else `end_session_endpoint` of the discovery document
(§3.1). It sends `client_id`, `post_logout_redirect_uri`, `state`,
`id_token_hint` when it holds an ID token in memory, and `ui_locales` as in
§3.2. Query parameters the endpoint already has are kept, its own `ui_locales`
among them.

- `post_logout_redirect_uri` is the app base, the same string as `redirect_uri`
  (§3.2). The app's owner registers it at the issuer: one that does not know it
  may keep the person on a page of its own.
- The runner keeps `{ state, returnTo }` in
  `sessionStorage["pwapp_pkce_signout:<k>"]`; it holds no token. A load with
  that `state` and no `code` removes the record and restores `returnTo` on the
  app's own origin. A runner MUST NOT take a return address from the URL.
- The sign-out in the app MUST NOT wait for the issuer or depend on it. The page
  stays where it is when there is no endpoint, §7 does not allow its address, or
  the issuer does not answer (the reference waits five seconds). A runner MUST
  NOT leave the page once a sign-in has begun, or the person has left it,
  meanwhile.
- While the record is there the issuer has not confirmed the sign-out: the next
  sign-in in that tab carries `prompt=login`, unless `authorizeUrl` has a
  `prompt`, a `max_age` or a request object of its own.
- Other tabs end as above and do not navigate. Neither does a session the issuer
  ended, a page inside a frame, nor a page whose host serves the tokens
  (`window.__pwfabric_getToken`, §3.3).

### 3.6 Resources: one token per API

An access token is good for one API. A page's connections may read several, so
the runner keeps **one access token per resource**
([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)).

- A resource is an absolute address (or the identifier the API's tokens are
  issued for). The app's own resource is `resource` of `auth.json`; a
  connection in `connections.json` MAY state its own `resource`
  ([definitions](definitions.md#connectionsjson)). A connection that states
  none uses the app's.
- `resource=<resource>` is sent on the authorize request and the code exchange
  when `auth.json` declares one, and on every refresh grant for that resource.
- A token is asked for the **session's** resource (none, or the app's own
  `resource`) from the session; for any other resource the runner redeems the
  refresh token with `resource=` on the refresh grant. Each token is kept until
  30 seconds before it expires. Requests for one resource are shared (one
  redemption, however many callers), and redemptions run one after the other,
  so a rotated refresh token is carried into the next.
- The token for a resource is the one handed to the host token seam (§3.3) and
  to a connection that names it.
- **Fallback to sign-in.** A session with no refresh token, or a refresh the
  issuer refuses with a `4xx`, ends the session and the visitor is asked to
  sign in again. An issuer that cannot be reached (§3.3)
  does not end it: the request for that resource fails and the session stays.

## 4. Door B — the app door

Used when `loginUrl` is present and `identity.topology` is not `external`, or
when `providers` is non-empty.

### 4.1 Password

`POST loginUrl` (or `registerUrl` when the visitor is creating an account)
with `Content-Type: application/json` and
`{ email, password }` (registration may add `displayName`, and under
`registration: "invite"` carries `invitation`). The answer is a
**door response**:

```json
{ "data": { "token": "q8Zr…", "expiresAt": "2026-10-13T09:12:03.000Z",
            "principal": { "id": "p_1", "email": "ada@example.com", "displayName": "Ada" } } }
```

A refusal is `{ "error": { "code": "…", "message": "…" } }` with a 4xx status.
A session server SHOULD answer every credential failure alike, so an address
cannot be probed. The page reads the refusal as a code, by status
(`__auth.error`, §6): `401`/`403` `refused`, `409` `exists`, another `4xx`
`invalid`, a `5xx` or an answer that is not a door response `server`, no
answer `network`.

### 4.2 Providers (through the app's origin)

A **provider** is a third-party sign-in the app declares by configuration
(`providers` in [definitions](definitions.md#authjson)): an OpenID Connect
issuer (`oidc`) or plain OAuth 2.0 (`oauth2`), with its own addresses, scopes
and profile mapping. The format names no provider, and a runner has no built-in
one.

The browser holds no provider client id, verifier or code: the host that
serves the app's origin brokers the provider. To sign in with a
provider the runner navigates to
`<startUrl>/<id>?returnTo=<path>`, where `<id>` is the declared provider's `id`
(the button's `method`) and `returnTo` is a path on the app's
own origin (a value not starting with `/`, or starting with `//` or `/\`, is
replaced by `/`). The app origin's sign-in endpoint runs the provider flow with
the session server and sends the visitor back to `returnTo` with the session in
an HttpOnly cookie on the app's origin. On failure it sends the visitor to
`returnTo?auth_error=<code>`.

**The flow the host runs** (the authorization code flow, [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749)):

1. It opens a transaction that is used once and expires, and sends the visitor
   to the authorize address (`authorizeUrl`, else discovered for `oidc`) with
   `response_type=code`, the `client_id`, the `redirect_uri`, the scopes joined
   by the declared `scopeSeparator`, the declared `authorizeParams`, a fresh
   `state` and, unless `pkce` is `false`, a PKCE S256 challenge
   ([RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)). The flow's own
   parameters cannot be overridden by `authorizeParams`.
2. The callback is accepted only with the transaction's `state`, once. A
   refused consent (`error=access_denied`) or another `error` returns the
   visitor with `auth_error` and no session.
3. **The code is redeemed by the host only**, whether the client is public or
   confidential; the browser never spends a code. The token request sends
   `Accept: application/json`; a confidential client presents its secret in
   the body or with HTTP Basic (`clientAuth`), and the secret is stored on the
   host, never in the app. The answer is JSON or form-encoded; an `error` in a
   `200` answer fails.
4. The host asks the userinfo address with the access token and maps the answer
   with `profile` (`subject`, `email`, `name`, as paths). When the profile has
   no e-mail and the provider has an `emailLookup`, it asks that address and
   takes the primary verified entry of the list. An `oidc` profile's e-mail
   counts only when it is verified: `email_verified` true, or the claim absent
   and the provider declares `trustEmail: true` (default `false`, so an e-mail
   with no `email_verified` is not trusted); `email_verified` false is never
   trusted. Without a trusted e-mail the round trip fails with `email_missing`.
5. The visitor is an app principal like any other (§1), distinct from a
   password visitor with the same e-mail address. The session is left in the
   HttpOnly cookie.

The codes of a failed round trip are `access_denied`, `invalid_request`,
`invalid_state`, `expired`, `email_missing` (the provider gave no verified
e-mail), `provider_error` and `server_error`. The app words them as
`auth.error.<code>` messages ([envelope §2.1](envelope.md#21-messages)).
Every address the host sends a code, a token or a credential to is `https`, or
loopback `http` for development (§7); the host refuses another one.

On load the runner:

1. reads and removes `auth_error` from the address (before routing), and shows
   it on the sign-in wall;
2. uses a session stored for this app, if any (§4.3), without a request;
3. otherwise, unless the topology is `external` or the provider is
   `oauth2-pkce`, asks `GET <gatewaySessionUrl>` with
   `credentials: same-origin` and the header `x-pwapp-request: 1`. A 200 answer
   with a `token` is a door response (or a bare `{ token, expiresAt,
   principal? }`); anything else — `{ data: { signedIn: false } }`, a 401, a
   static host's index page, a network error — means no session. The answer
   is stored (§4.3).

The app origin's session endpoint MUST answer only requests carrying
`x-pwapp-request: 1`, so a cross-site page cannot read a session out.

**Nobody signed in is not an error.** The runner asks on every boot with
nothing stored, so for a request without a live session cookie the endpoint
MUST answer `200 { data: { signedIn: false } }` — not a 4xx, which the
browser reports as a failed request on every signed-out visit. A live
session answers `200 { data: { signedIn: true, token, expiresAt, principal } }`.
A 401 stays the answer of an endpoint that needs a session (§8).

### 4.3 The session

The runner stores `{ token, expiresAt, principal? }` in
`sessionStorage["pwapp_session:<appId>"]` (see
[envelope §4](envelope.md#4-per-page) for `appId`). An entry that is
unparsable or whose `expiresAt` has passed is deleted on read. `sessionStorage`
means closing the tab ends the session. There is no refresh: when the session
expires the visitor signs in again.

When the stored session has no name or e-mail, the runner asks once
`GET sessionUrl` with `x-app-session: <token>`; the answer
`{ data: { principal } }` is merged into the stored session. Any failure leaves
the session as it was.

### 4.4 Sign-out

The runner, in parallel and ignoring failures, posts
`POST logoutUrl` with `x-app-session: <token>` (revoking the token) and
`POST <gatewayLogoutUrl>` with `credentials: same-origin` and
`x-pwapp-request: 1` (deleting the cookie). Then it clears the stored session,
forgets the PKCE session if any, clears its data caches, and re-evaluates the
gate. A second sign-out while one is in flight is the same sign-out.

The cookie is `HttpOnly`, so only the gateway can end that session. Until it has
answered a sign-out with a `2xx`, a runner keeps a digest of the token in
`localStorage["pwapp_signed_out:<gatewayLogoutUrl, absolute>"]` (the cookie is
the gateway's, not the app's), beside those of the sign-outs before it
(the reference keeps five): when the next page's session check (§4.2) answers one
of these tokens, the runner MUST NOT sign the person in with it, and posts to
`gatewayLogoutUrl` again. A session with another token is a new sign-in.

## 5. The gate

**The app's own sign-in screen.** When `project.json` declares
`signInSurfaceId`, the runner draws that page wherever the visitor has to, or
asks to, sign in — inside the app's shell, at the address they are on — and
never draws its own wall or dialog: in front of every page while the app is
gated (below), and when the page asks to sign in or register with nothing to
send (§6). The screen reads `__auth` and fires `auth:*` actions like any page.
A route change takes it down; a sign-in draws the page the visitor was on. A
host that gates receipts MUST serve this one receipt without a session — it
is the page a visitor signs in on. The runner falls back to its own wall only
when the screen cannot be drawn.

The runner's own wall and dialog take the focus when they are drawn, except
inside a frame whose visitor has not used it yet (no user activation in the
framed document): the focus stays with the page around the frame.

The app is **gated** when `project.identity.required` is true and there is
neither an issuer session nor an app session. While gated the runner fetches
no receipt (but the sign-in screen's) and, when the app has no sign-in
screen, renders a sign-in wall: a password form when the app door has a
`loginUrl`, provider buttons for `providers`, an issuer button when Door A is
configured. A `required` app with no way in has no `auth.json` (§2); the
runner still gates it — `required` comes from the app's identity, not from
`auth.json` — and shows the wall with a disabled sign-in control and the
`gate.noProvider` message. It never lets the visitor through.
The wall removes itself the moment a session appears and the refused
page renders. Every word on it is the app's (`gate.*`, `session.*`,
`auth.error.*` messages, [envelope §2.1](envelope.md#21-messages)); a refusal
from the door is shown as `session.refused`, never as the server's sentence.
The wall offers to register only when `registration` is `open`.

On an app that does not require sign-in, the same screen opens **on demand**
(§6), dismissible, and without the wall's sentence: it never tells a visitor
of an optional-sign-in app that they need to sign in (`gate.body` is the
wall's alone).

The wall protects the view. Receipts on a plain static host are files anyone
can fetch; only a host that checks the credential on receipt requests (§7), and
a session server that refuses data, enforce sign-in.

## 6. Identity on the page

**State.** The page reads the visitor as `__auth` and its shorthand `me`
([expressions §2](expressions.md#2-names-in-the-page-scope)):

```json
{ "signedIn": true,
  "user": { "id": "p_1", "name": "Ada", "email": "ada@example.com", "roles": ["staff"] },
  "methods": ["password", "google"], "registration": "open", "error": null }
```

- `user` is from either door (the app session's principal, else the issuer
  session's user); a member a door did not supply is absent, `roles` is
  always a list. `me` is `user`, `null` while nobody is signed in.
- `methods` — the ways in, in this order: `password` (a `loginUrl`, never for
  an `external` app), each `providers[].method` (the provider's `id`, in the
  order the app declared them), `issuer` for Door A. Empty
  when the app has no way in.
- `registration` — as `auth.json` says (§2); `closed` when it says nothing.
- `pending` — `true` while the host does not know yet who the visitor is (the
  page's first frame, and the render that adopts it; `signedIn` reads false
  meanwhile); absent once it knows. A `requiresSession` source waits, loading
  ([data-protocol §2.6](data-protocol.md#26-sources-that-need-a-session)).
- `error` — why the last attempt did not succeed, a code: the password
  door's (§4.1: `refused`, `exists`, `invalid`, `server`, `network`),
  `unavailable` (a method or registration the app does not offer), or the
  `?auth_error=` code of a provider round trip, lower-cased (`access_denied`
  …; a value that is not a plain identifier reads `error`). `null` once
  signed in, and after a sign-in or sign-out.

It carries no token and no session id. A refused password changes `__auth`
without drawing the page again, so the form keeps what the visitor typed.

**Actions.** Any block asks with an action
([data-protocol §1.2](data-protocol.md#12-actions)) — its `action` prop on
click, a form's `onSubmitAction`, a behavior, or the `payload.action` its
event carries:

| Action | The runner |
|---|---|
| `auth:signIn` with a form's `email` and `password` | posts them to `loginUrl` (§4.1). |
| `auth:signIn`, `method: "password"`, nothing to send | shows where to sign in: the app's sign-in screen, else its own dialog (§5). |
| `auth:signIn`, `method` a provider | leaves for that provider (§4.2). |
| `auth:signIn`, `method: "issuer"` | starts Door A (§3.2). |
| `auth:signIn`, no `method`, nothing to send | exactly one provider and no password door: that provider; only an issuer: the issuer; otherwise shows where to sign in. |
| `auth:register` with `email`, `password` (`name`, `invitation`) | posts them to `registerUrl` — under `open`, or under `invite` with an `invitation`. |
| `auth:register`, nothing to send | shows where to register. |
| `auth:signOut` | signs out (§4.4, §3.5). |

A method the app does not offer, or a registration it does not take, sets
`error: "unavailable"`. An app with no way in ignores them all.

**The account control.** When `navigation.json` declares `account`, the runner injects into every
block of the type `account.placement` names (each type, when it is a list) the prop

```json
{ "state": "signed-in", "name": "Ada", "email": "ada@example.com", "avatarSrc": "…",
  "profileHref": "#/profile", "links": [{ "label": "Orders", "href": "#/orders" }],
  "signInLabel": "Sign in", "signOutLabel": "Sign out", "profileLabel": "Profile",
  "greetingLabel": "Welcome, Ada" }
```

with hrefs already in the router's form, and the labels the app's
`account.signIn`, `account.signOut`, `account.profile` and (signed in only)
`account.greeting` messages ([envelope §2.1](envelope.md#21-messages)). The
runner rewrites no text the app wrote: a greeting in the app's own shell is
the app's. When the app has no way in, the slot
is left empty. On the app's own sign-in screen (`signInSurfaceId`, §5) the
runner injects no control while no visitor is signed in: that page is the
way in, and its form's own submit is the one "Sign in" on it. Its sign-in and
sign-out are the actions above.

**The fallback bar.** Only for an app that draws no way in of its own — no
`account` slot and no sign-in screen — the runner draws a session bar after
the app: an `aside` landmark named by `pill.region`, its controls at least
44 × 44 CSS px, its words the app's `pill.*` messages.

## 7. Credentials on requests

**Receipts.** A receipt request carries exactly one credential: the app
session as `x-app-session: <token>`, else the door token (§3.4) as
`Authorization: Bearer <token>`, else nothing. A host that gates receipts reads
either header.

**No token over plain http.** A runner and a host MUST NOT send a bearer token,
a refresh token, an authorization code or a client credential to an `http:`
address, except on a loopback host (`localhost`, `127.0.0.1`, `[::1]` or
`*.localhost`), for local development. It applies to the issuer's endpoints
(§3.1), its end-session endpoint (§3.5), the declared bases below, the library address of an edited app file
([hosting-security §6](hosting-security.md#6-app-files-edited-in-a-library)),
and the token requests of a provider (§4.2). A request that would break it is
not made, and the reason names the address.

**Data.** A data request whose source names an `authProviderRef` gets
`Authorization: Bearer <token>` only when the ref, without trailing slashes,
equals the app's own API base (§2): the app session token, else the issuer's
access token. Any other ref gets no token. A visitor's credential MUST NOT
reach a third party. An external-issuer app that does not state `apiBase` has no
own API base, so this rule never sends a token for its own records (§9).

**Declared bases.** A `rest` source that names **no** `authProviderRef` carries
the visitor's token when its address lies under a base the app has declared:
the `apiBase` of an external issuer's `auth.json` (the app's token), or the
`resource` of a connection that is an absolute address (that resource's token,
§3.6). A request is under a base when its address starts with the base followed
by `/`, `?`, `#` or its end. Nothing else is ever answered with a token: an
address under no declared base, or on another host, gets none. A request's
address is read against the page before it is compared, so a relative address,
`//host/base`, user information or `..` cannot move a token to another base;
an `authProviderRef` that is an address (an `http(s)` address, or a path such
as `/api`) sends the token only to an address under it, and one that cannot be
resolved gets none. Declaring
`apiBase` also makes a connector-less `entity` source the app's own records at
`<apiBase>/records/…`, as for a door's base.

**No request that can only be refused.** A source marked `requiresSession`
([data-protocol §2.6](data-protocol.md#26-sources-that-need-a-session)) is
not sent while nobody is signed in: it binds `__errors.<id>`
`"unauthenticated"` and no rows, as a `401` would; while the host does not
know yet who is signed in (`__auth.pending`), it is loading and not sent
either. Signing in fetches it with
the credential above; signing out settles it again without a request. So a
signed-out visit to a page that reads the visitor's own records (`read own`)
costs no refused request.

## 8. The session server (informative)

What a session server answering the app door does, as implemented by the
reference platform:

| Request | Answer |
|---|---|
| `POST <base>/register` `{ email, password (≥ 8), displayName?, invitation? }` | `201` door response; `409` when the account exists; `403 REGISTRATION_CLOSED` under `closed`; `403 INVITATION_REQUIRED` under `invite` without a valid invitation |
| `POST <base>/login` `{ email, password }` | `200` door response; `401` for every credential failure — including, under `invite` and `closed`, an account that does not exist |
| `POST <base>/logout` with `x-app-session` or bearer | `200 { data: { signedOut: true } }`; idempotent |
| `GET <base>/session` with `x-app-session` or bearer | `200 { data: { principal } }`; `principal` is `null` only for apps that allow anonymous visitors |
| `GET <gateway>/_auth/session` with `x-pwapp-request: 1` | `200 { data: { signedIn: true, token, expiresAt, principal } }` for the cookie's session; `200 { data: { signedIn: false } }` without one (§4.2) |

A door response's `principal` MAY carry `roles` — the app roles
(`access.roles`) the owner assigned to that account; a runner reads them into
`__auth.user.roles`. Registering grants none.

It accepts the credential on `x-app-session` or `Authorization: Bearer`, stores
only a hash of the session token, and refuses a gated app's requests without a
session with `401 { error: { code: "SIGN_IN_REQUIRED", … } }`. For an external
issuer it verifies the bearer JWT against the issuer's keys (`jwksUri`): RSA
signatures, `iss` equal to the issuer, `aud` containing `audience` (else
`clientId`), and `exp`. Which
claims carry the caller's id and e-mail is the server's declaration: the
reference development host reads `issuer.subjectClaim` (default `sub`) and
`issuer.emailClaim` (default `email`, believed only with `email_verified`;
another claim only because the declaration says its issuer assigns it).

## 9. Known limitation: external issuer and the app's own records

> To be resolved in a later format version. This section records the
> behaviour of format 1.0; it is not a requirement on new implementations.

An external-issuer `auth.json` carries no door address the own API base can
be derived from (§2) — the issuer is the door — so an external-issuer app that
does not state `apiBase` has no own API base, and:

1. A data request whose source names `authProviderRef: "<base>"` (the shape a
   publisher writes for the app's own records, see
   [data-protocol §2.2](data-protocol.md#22-entity)) gets **no**
   `Authorization` header: the ref matches no own base, and §7 sends nothing
   to an unmatched ref.
2. Neither the issuer's access token nor the door token (§3.4) is sent with
   those requests. The door token reaches the session server on **receipt**
   requests only (§7).
3. A session server that gates the app therefore answers the app's own record
   requests `401 SIGN_IN_REQUIRED` even after the visitor has signed in; the
   source binds no rows and its error state, code `401`
   ([data-protocol §2.5](data-protocol.md#25-failure)). A session server that
   does not gate the records serves them anonymously.

Sources served by a connection's engine (`entity` sources with a
`connector`) are not affected: the runner hands an engine the issuer's access
token directly, without the own-base rule.

An external-issuer app that states `apiBase` has an own base, and §7 sends
the issuer's access token to it.

## Conformance

- `examples/session-protocol/{valid,invalid}/*.json` — door responses.
- `examples/envelope.auth/{valid,invalid}/*.json` — the addresses document.
- A scripted exchange fixture (requests a runner makes, answers a session
  server gives) is reserved for `fixtures/`.
