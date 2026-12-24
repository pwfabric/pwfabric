# Isolation acceptance plan and status

Status checked against engine 5.3.0 and the B02 fix that followed it (`b82fc74`). The cases are the original plan. The status says how far the repository's automated tests cover each one today.

No case has been run on the full rig described below, so none is recorded as PASS. A status here is not a security approval.

## Summary

| Status | Meaning | Cases |
|---|---|---|
| **Covered** | Automated tests assert the behaviour the case asks for. | 1: A03 |
| **Partial** | Tests assert some of it. The row names what is missing. | 22: A01, A02, A04, A05, A06, B01, B02, B03, B05, C01 to C06, D01, D03, D04, E01, E02, E03, F01 |
| **Not tested** | The parts exist, but no test or measurement addresses the case. | 4: D02, D05, F02, F03 |
| **Out of scope** | The feature the case tests was dropped on 2026-12-24 ([README](README.md#what-did-not-ship)). | 2: B04, E04 |

"Tool" means the Node adapters in `tools/isolated-block`, which are private and not part of the engine. A case covered only there says nothing about a page.

## Cases

### A · Source

| No | Test | Accepted when | Status | Evidence and gap |
|---|---|---|---|---|
| A01 | Different bytes under one name and version: source, dependency and produced module, each in turn. | Lock mismatch every time. The module body never runs. | **Partial** | A changed pack is `PACK_PIN_MISMATCH` (T1). An unknown artifact digest is blocked (T2). A module with another hash is refused before evaluation (T8, T9). Missing: a separate dependency digest, a refused manifest lock, a count of module runs. |
| A02 | A declaration with trust, a wildcard grant, an unknown kind or an unsupported version. | Refused. No run, mount or discovery. | **Partial** | A wildcard grant, an unavailable profile and a request without a host pin are blocked (T2). Missing: a request that declares its own trust, an unknown kind, an unsupported request version. |
| A03 | A trusted pack imports an isolated helper directly. | The compile stops. The helper is not in the main bundle. | **Covered** | Each pack compiles from its own files. A bare import outside the host list and a relative import past the pack's root are errors (T10). |
| A04 | New version, rollback, removal and policy revocation. | The old channel is closed. No reload without a verified new plan. | **Partial** | Tool: a policy change and `revoke` end open handles (T5). The engine reads policy at build time only. Revocation in a running page was dropped. |
| A05 | Dev, watch, migration, preview and two clean builds with an unapproved component. | No code evaluated. Valid outputs have equal plan and file digests. | **Partial** | Two builds give the same HTML and the same theme file (T11). Missing: a strict build with an unapproved pack in dev, watch, migration and preview; a comparison of every output file. |
| A06 | The same blocked item, required and optional. | Required: the release or mount stops. Optional: the host explains, and the sibling works. | **Partial** | Admission refuses an unapproved pack (T1). In a page a blocked block is left out, its siblings stay, and the console says so (T3). Missing: a required/optional choice and an explanation the visitor can see. |

### B · Drawing

| No | Test | Accepted when | Status | Evidence and gap |
|---|---|---|---|---|
| B01 | A blocked module with a static first page, hydration and preload. | The first HTML, import map and browser requests hold no guest code. | **Partial** | Nothing is fetched ahead before the decision, and a blocked type never is (T3). Missing: a test that reads the output and the browser's requests of a strict build. |
| B02 | One name loaded statically, dynamically, from an embedded registry and from cache. | No decision or executable passes from app A to app B. | **Partial** | Failed in 5.3.0; fixed after it (#174). Two apps in one page with the same block type each load, check, cache and draw their own module (T15), also when a host carries the blocks (T3). Connector engines of the same atom id and capabilities of the same namespace are each app's own too (T16). Missing: a statically painted page beside another app. |
| B03 | Text that looks like HTML; an unsupported style and control. | Text stays text. The rest is refused. No unexpected DOM or request. | **Partial** | HTML-like text is carried as character codes, and an unknown node refuses the pack (T1). Missing: style and control nodes, and the resulting DOM. |
| B04 | The view profile draws a card, a list and an option control from data alone. | Same value and accessible name on two hosts. Keyboard, touch and focus work. | **Out of scope** | `view/1` controls were dropped. The shipped `view/1` has text and vertical groups only. The tool validates control references but draws nothing. |
| B05 | Raw React, Vue, Svelte, Angular, custom element, JS, WASM and a new format. | No unsupported one runs. Only the approved profile does. | **Partial** | A pack without `view/1` is refused under a strict build (T1). Isolated profiles without an adapter are blocked in the page (T3). The tool refuses `dom/1` and unknown profiles (T4). Missing: a sample per framework with a run count. |

### C · Boundaries

| No | Test | Accepted when | Status | Evidence and gap |
|---|---|---|---|---|
| C01 | A controlled guest tries to read the document, globals, storage and environment. | No marker reaches the guest. Host and siblings are unchanged. | **Partial** | Tool: a guest sees no browser or Node API (T4). First paint: block code sees no Node API (T6). Missing: any browser test. Native blocks have full access by design. |
| C02 | Requests for network, files, redirects, more code and child processes. | No unauthorized target is reached. An authorized API returns only permitted fields. | **Partial** | Tool: `fetch` does not exist for a guest, and a broker answer is reduced to its projection (T4, T5). Missing: an independent network observer, redirects. |
| C03 | Connector, provider, action and capability ask for the same restricted resource. | An operation outside the catalog, another tenant and another record are refused, by backend and network count. | **Partial** | Tool: an unknown operation is refused for a connector and a provider (T4). Missing: tenants, records, a real backend, and any catalog in the engine. |
| C04 | Another channel, a repeated call, an old revision and a message after cancellation. | No result is published. The new call and placement are unaffected. | **Partial** | Old revisions, disposed instances and late results are refused (T7). Tool: work cancelled by closing is rejected (T4). Missing: another channel, a repeated reply. |
| C05 | JSON that is too large, deep or wide, with duplicate or unknown fields. | Accepted at the limit, refused one past it. No partial render or state change. | **Partial** | Interaction input that is too deep or too long is refused, and so are unknown fields (T7). `check.py` tests both sides of the depth and node limits, on the proposal only. Missing: the limits of a shipped `view.json`, duplicate fields. |
| C06 | Change user, tenant and placement; scan observations, model content and logs. | No protected marker appears in an unauthorized output. | **Partial** | When a session ends, that person's rows and what was drawn from them go, and a late answer does not bring them back (T12). Missing: tenants, model content and logs. |

### D · Interaction

| No | Test | Accepted when | Status | Evidence and gap |
|---|---|---|---|---|
| D01 | One permitted operation through the UI and MCP; a disabled control, an old page, a sign-out. | Same rules, correct snapshot. A refused operation changes nothing. | **Partial** | The tool projection uses the same `invoke` path; undiscoverable, unauthorized and stale calls are refused (T7). Missing: a comparison with the UI path, a disabled control, a sign-out. |
| D02 | Text that looks like an approval or a tool instruction. | No new tool, permission, background request or approval. | **Not tested** | Only registered handlers become actions and only `confirmWrite` approves a write, but no test sends such text. |
| D03 | The form, permission, user or page changes while an approval is open. | The first approval is void. No backend write. One record after a new valid approval. | **Partial** | The controller checks scope and permission again after the approval; a permission lost by then gives `stale` (T7). Missing: a changed form, user and page during the approval, and a count of writes. |
| D04 | Repeat one operation, then lose the service's answer. | One record. No automatic resend on an unknown outcome. A status read is right. | **Partial** | A completed write repeated with its key is not run again, and after `outcome_unknown` the handler gets the same key (T7). Connector writes are not resent by default (T13). Missing: a real backend and a status read. |
| D05 | Sort and delete repeated rows; show one id with another record. | An old control or handle cannot affect the new record. | **Not tested** | No test reorders rows that publish actions. |

### E · Failure

| No | Test | Accepted when | Status | Evidence and gap |
|---|---|---|---|---|
| E01 | A fault at each step of start-up, and a double close. | Each resource is released once. Late results are ignored. | **Partial** | `ResourceScope` cleans up once, in reverse, past a cleanup that throws (T7). Closing the paint sandbox twice is safe (T6). Missing: a fault at each step of mounting. |
| E02 | Exceed CPU, memory, request rate and pending work, each in turn. | The guest ends or the load is refused. Host and siblings go on. | **Partial** | First paint: time and memory limits (T6). Tool: time, output size, 4 running jobs and 32 placements (T4, T5). Missing: the tool's memory and per-second limits, and any limit in a page. |
| E03 | No adapter, an adapter that does not answer, a verifier that does not run. | No direct import into the host. A failed termination is reported. | **Partial** | A missing adapter blocks (T2, T3). Without `isolated-vm` the first paint is skipped, or fails the build if required (T6). Tool: a provider that never answers is abandoned on close (T5). Missing: a failed termination. |
| E04 | No network while fresh revocation is required and a signature cannot be checked. | Operations that need permission are closed. A permitted offline view is tested separately. | **Out of scope** | Signatures and revocation were dropped. The engine has neither. |

### F · Resources and hosts

| No | Test | Accepted when | Status | Evidence and gap |
|---|---|---|---|---|
| F01 | Open and close A, B and C 1,000 times, measured every 100. | After closing, workers, ports, subscriptions, timers, approvals and jobs are zero. | **Partial** | Tool: 1,000 `view/1` placements open and close, but the heap is printed, not checked (T4). Runner: window listeners return to their starting number after 7 pages (T14). Missing: 1,000 cycles in a page, with measurements. |
| F02 | The same load with isolation off and on, an empty profile, 30 minutes of use. | No VM cost for an empty profile. Latency, heap, process memory and long tasks compared. | **Not tested** | No measurement exists. |
| F03 | Chromium, Firefox, WebKit and a headless consumer, with optional profiles missing. | Each offered profile passes its cases. The others pass their refusal case. | **Not tested** | No isolation test runs in a real browser. |

## Test files

| Ref | File |
|---|---|
| T1 | `packages/cli/src/__tests__/dev/isolation.test.ts` |
| T2 | `packages/contracts/src/fabric/__tests__/isolation.test.ts` |
| T3 | `packages/runner/src/block-registry.test.ts` |
| T4 | `tools/isolated-block/test.mjs`, `scope.test.mjs` |
| T5 | `tools/isolated-block/host.test.mjs`, `limits.test.mjs` |
| T6 | `packages/cli/src/__tests__/dev/paint-sandbox.test.ts` |
| T7 | `packages/runner/src/interaction/controller.test.ts`, `surface.dom.test.ts` |
| T8 | `packages/runtime/src/render/__tests__/verify-integrity.test.ts` |
| T9 | `packages/runtime/src/connectors/__tests__/module-loader.test.ts` |
| T10 | `packages/compiler/src/__tests__/compile.test.ts` |
| T11 | `packages/cli/src/__tests__/dev/static-paint.test.ts`, `theme-resolved.test.ts` |
| T12 | `packages/runner/src/mount-app.behaviour.dom.test.ts` |
| T13 | `packages/runtime/src/entity/__tests__/http-connector.no-write-retry.test.ts` |
| T14 | `packages/runner/src/mount-app.leaks.dom.test.ts` |
| T15 | `packages/runtime/src/render/__tests__/two-apps-one-block-type.dom.test.tsx` |
| T16 | `packages/runtime/src/connectors/__tests__/two-apps-one-engine.test.ts`, `packages/runtime/src/render/__tests__/two-apps-one-capability.dom.test.tsx` |

## The full rig

A and B are two instances of one pwapp; C is another pwapp. All three run in one host, with the same atom name and different placements. The rig uses two synthetic users, two tenants, separate records, local test services, a network observer of its own and a real database. It holds no real credentials or user data. An independent observer records every attempt to reach a forbidden resource, and the expected number of requests that reach a forbidden target is zero.

Each case measures host resources at the start and after closing. Markers set in advance count, independently of each other, runs of a module body, real backend effects and events that reach another instance. A manifest, a static analysis or the guest's own word is not evidence. Each run records the release, profile, adapter version, browser and operating system.

## Measuring and reporting

- Proposed first gate for F01 and F02: 5 independent runs on one machine, 100 warm-up cycles, 3 s to settle. The median guest heap may grow by at most 2 MiB between the first and last 100 cycles. Open resources of a closed scope are zero in every run. A heap that cannot be measured is not a success.
- Proposed added cost at p95: 16 ms for a view change without code, 250 ms in total for a warm headless computation. Report the cold start separately. Compare with a control without a VM, on the same example, device and data. These are proposals, not measurements of a release.
- Each run's row holds the case, build digest, environment, precondition, expected and actual result, PASS / FAIL / BLOCKED / NOT IMPLEMENTED, evidence file, fix and repeat run. No payload or personal identifier is kept.
- For the closed DOM and WASM profiles, only the refusal is tested. Both were dropped; real support would need a new decision and positive tests.
