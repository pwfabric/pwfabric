# PWFabric · Third-party code isolation

[Design (Turkish)](DESIGN.tr.md) · [Diagram](architecture.svg) · [Implementer's annex (Turkish)](INTEGRATION.tr.md) · [Acceptance plan and status](ACCEPTANCE.md)

**Status: partly shipped.** Checked against engine 5.3.0 and the B02 fix that followed it (`b82fc74`). The code is the source of truth; where this folder and the code disagree, the code is right. The normative text for what shipped is the specification, `hosting-security.md` section 7.

5.0 shipped the trust decision at build time: exact pack pins, an operator's list of trusted packs, and `view/1`, a data-only rendering of a pack that is not on the list. It did not ship a place to run untrusted code. In a page, every module that loads runs with the page's full authority.

`DESIGN.tr.md` and `INTEGRATION.tr.md` are the original proposal, written against the 5.0.0 candidate `7d6dd5b9b2cc1fe61e6dcb099207667555679f2c`. They describe the target, not the engine.

## What shipped

| Part | What the engine does | Where |
|---|---|---|
| Pack pins | A pinned pack compiles only when its content hash equals the pin; else `PACK_PIN_MISMATCH`. | [`cli/src/dev/isolation.ts`](../../packages/cli/src/dev/isolation.ts) `admitDependency` |
| Operator trust list | `PWF_TRUSTED_PACKS` or `PWF_TRUSTED_PACKS_FILE` makes a build strict: only listed digests run natively. With neither set, every pack that matches its pin is trusted. | same file, `trustPolicyFromEnv` |
| `view/1`, text and stack | Under a strict build, an unlisted pack is drawn from the `view.json` of its blocks (`PACK_VIEW_ONLY`) when it holds only blocks and each has a valid one. Its own code is not compiled. Otherwise the build fails with `PACK_NOT_APPROVED`. | same file, `viewOnly` |
| Execution decision | `decideExecution` answers `trusted`, `isolated` or `blocked` against exact pins. The build runs it for every block and capability the app uses and writes the answer into the block and capability manifests. | [`contracts/src/fabric/isolation.ts`](../../packages/contracts/src/fabric/isolation.ts), `blockExecution` |
| Loading in the page | The runner follows that answer: `trusted` with `native` and `isolated` with `view/1` load, every other profile is blocked. A module needs an integrity. A host may decide itself with `authorizeBlock` and `authorizeEngine`. | [`runner/src/block-registry.ts`](../../packages/runner/src/block-registry.ts), `mount-app.ts` |
| Manifest locks | The boot script carries the hashes of the block, engine and capability manifests, and the runner refuses a manifest that differs. | [`runner/src/run-app.ts`](../../packages/runner/src/run-app.ts) |
| First paint sandbox | The build runs block code for the first HTML in `isolated-vm`: no Node APIs, a time limit per call, a memory limit. | [`cli/src/dev/paint-sandbox.ts`](../../packages/cli/src/dev/paint-sandbox.ts) |

The build performs the `view/1` rendering itself: it generates a display component from the checked text. The page then loads that component as an ordinary module.

### Who it protects today

| Who | What they get | Limit |
|---|---|---|
| The app's developer | The pin check, with nothing to set up: a cached pack that changed stops the build. | Adding a pack is trusting it. Without a trust list, every pack that matches its pin runs with full authority. |
| Whoever runs the build: a CI, or a service that builds other people's apps | `PWF_TRUSTED_PACKS` decides which packs run natively. | It has no effect until it is set. |
| The visitor | Indirectly: the code of an unlisted pack is not in the output. | Only when the build had a trust list. |

Nobody can yet run the code of a pack they have not reviewed and stay safe.

### Available as a private tool, not in the engine

[`tools/isolated-block`](../../tools/isolated-block/README.md) holds Node adapters for `view/1` (with controls), `compute-js/1` (QuickJS in a worker), `compute-wasm/1` (one numeric function) and `broker/1` (named reads). CI runs its tests. It is not published, and neither `pwf` nor the runner uses it.

## What did not ship

Decided on 2026-12-24: `compute-js/1` and `broker/1`, with what they need, are **deferred**, with no date. A **dropped** part is not planned, and taking it up again needs a new decision. The decision did not cover the two parts marked open.

| Part of the design | State in 5.3.0 | Deferred or dropped |
|---|---|---|
| Running `compute-js/1` in the engine | The name is in the contract; the page blocks it. | **Deferred** |
| Running `broker/1` in the engine; a host catalog of operations | The name is in the contract. Connectors and providers run natively. | **Deferred** |
| Running `compute-wasm/1` in the engine | The name is in the contract; the page blocks it. | **Dropped** |
| `dom/1` for React, Vue, Svelte, Angular and custom elements | Not in the contract. | **Dropped** |
| `view/1` controls | A `control` node makes `view.json` invalid in a build. | **Dropped** |
| Package `request` and host `policy` documents | No tool reads them. The build creates its own pins, with no grants and epoch 1. | **Deferred**, with the two profiles |
| A separate dependency closure digest | The build uses the pack digest for both source and closure. | Open |
| One signed execution plan; revocation; offline rules | Hashes are locked in the boot script. Nothing is signed or revoked. | **Dropped** |
| Per-placement scope, quotas and policy epoch in a running page | The placement in every decision is `app`. Policy is read at build time only. | **Deferred**, with the two profiles |
| Optional blocks with a visible explanation (`essential`) | A refused pack always fails the build. In the page a blocked block is left out, with a console warning. | Open |

## The engine changes the design asked for

This follows the table "Motorda değişecek noktalar" in `DESIGN.tr.md`.

| Point | State |
|---|---|
| `pack/src/hash.ts`, `compiler/src/screen.ts` | Done. The screen does not raise trust; the decision is made separately. |
| `cli/src/dev/assemble.ts`, `compile.ts` | Mostly done. Admission comes before compilation and the decision names the module digest. There is no separate plan document. |
| `cli/src/dev/static-paint.ts` | Done. The code of an unlisted pack is left out before evaluation, and `node:vm` is no longer used. |
| `runner/src/block-registry.ts`, `embed/load-blocks.ts` | Done for fetched blocks, early loading included. Blocks a host carries itself (`staticBlocks`) are trusted by default. |
| `runtime/src/render/dynamic-block-loader.ts` | Done after 5.3.0 (#174). A module is kept by block type and content hash, so two apps in one page do not share one by name. See B02 in the acceptance plan. |
| `runtime/src/connectors/module-loader.ts` | Partly done. The integrity is checked, a host can refuse an engine, and an engine is kept by atom id, content hash and export, so two apps in one page do not share one by name. There is no operation catalog. |
| `runner/src/interaction/surface.ts` | Done for trusted blocks: `pw:publish` needs the host's `allowBlock`. There are no isolated placements to register. |
| `runner/src/interaction/controller.ts` | Partly done. `allowBlock` filters which blocks publish. A write whose handler throws is still `failed`, not `outcome_unknown`. |
| `runner/src/mount-app.ts`, `interaction/resource-scope.ts` | Partly done. Closing is ordered and safe to repeat. There is no closing step a host can await. |

## Contract files

These are the proposal's formats. The engine reads none of them.

| Schema | Example and meaning |
|---|---|
| [request](schemas/request.schema.json) | [The operations a package asks for](examples/request.json). `atom` is a local, unique name in the host's plan, not a file path. |
| [policy](schemas/policy.schema.json) | [The host's decision for one placement](examples/policy.json). The digests are placeholders and cannot be used in a real release. |
| [message](schemas/message.schema.json) | [A call](examples/evaluate.json) and its [result](examples/result.json) or [fault](examples/fault.json). |
| [view](schemas/view.schema.json) | [A view](examples/view.json): text, a vertical group, and a control the host approved. |

A `view.json` that `pwf` accepts is narrower: exactly `{ "profile": "view/1", "root": … }`, with `text` and `stack` nodes only, at most 8 KiB, 64 nodes and 6 levels.

A valid document is never permission to load. The proposal also asks for these semantic checks:

1. A request covers one atom of one pinned pack. App, pack, exact version, source, closure, artifact bytes and placement come from the host's trusted plan, never from the version alone. Ids are not trimmed or converted.
2. `view/1` takes blocks and renderers, `compute-js/1` takes blocks, handlers and capabilities, `broker/1` takes connectors and providers. An unknown profile or a missing adapter is refused.
3. Required and optional operations do not overlap. A grant nobody asked for and a missing required grant are errors. A control needs an operation whose effect is `ui`. In the example, `quantity_read` gives the permitted number, `quantity_set` writes 50, 100 or 250 to the placement, and `quantity_hint` is optional.
4. A message is unprivileged data. The host checks channel ownership, size and rate before it parses JSON, and version and fields before it uses them. A view is at most 6 levels deep, the root being level 1, and 64 nodes in all.
5. A lock lists every source as `[name, version, digest]` with the `hashPack` digest, without duplicates, sorted by canonical JSON bytes. Cycles and two contents for one name and version are refused.

`decideExecution` implements the identity, profile and grant rules of 1 to 3. It has no operation catalog.

## Running the checks

With Python 3 and `jsonschema` 4.x, in this folder:

```sh
python3 check.py
```

It checks the example documents, the [changed cases](examples/cases.json) and the tree limits, and prints [this result](design-check.txt). It knows only the example catalog. It does not test the engine and must not be used to authorize anything.

The adapter tests run from the repository root, after `pnpm install` and a build of `@pwfabric/contracts`:

```sh
pnpm --filter @pwfabric/isolated-block test
```

[quickjs-baseline.txt](quickjs-baseline.txt) is the recorded output of its first test file, `test.mjs`.
