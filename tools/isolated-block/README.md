# Restricted execution in PWFabric

## Portable views

The CLI checks a dependency's hash against the application pin before compilation. For a native dependency the operator must also grant its digest in PWF_TRUSTED_PACKS. The application source, build tools and native dependencies are privileged code.

An unapproved dependency can supply a data-only rendering for **every** block in the pack. Place view.json next to component.tsx and manifest.json. The host does not compile or ship the package's component, helpers, styles, or callbacks through this path. It generates a display component from the checked text. Rejection of any atom rejects the entire dependency.

```json
{
  "profile": "view/1",
  "root": {
    "kind": "stack",
    "children": [
      {"kind":"text","text":"Example"},
      {"kind":"text","text":"Read only"}
    ]
  }
}
```

This portable subset supports 8 KiB per view, 64 nodes, depth 6, 1–16 children per stack and 512 UTF-16 units per text. It has no input, secrets, scripts, forms, host controls or network grants. The CLI tests cover the view/1 path of a build (`packages/cli/src/__tests__/dev/isolation.test.ts`). Mixing unknown engines with a view requires separating those engines into another pack.

## Node host

Build @pwfabric/contracts and install this directory's dependencies with pnpm install (it is a workspace package). Run its tests with `pnpm --filter @pwfabric/isolated-block test`. The trusted host supplies a policy lookup, public data projection and operation catalog. Bind createIsolationHost from host.mjs to an app AbortSignal. Call revoke on policy, login or page changes and await close on teardown. Policy ownership and change detection belong to the host.

The host caps an application at 32 active placements, 4 in-flight jobs and 40 starts per rolling second. Excess starts fail. Each placement permits one active job and 10 starts per rolling second. The Node adapter accepts four explicit profiles.

- view/1 supports a validated tree and host-authorized control references. Host-owned actions still require live authorization. The portable CLI subset only accepts stack and text.
- compute-js/1 uses a fresh QuickJS runtime in a Node worker. The input is publicJSON, the return value JSON encoded as a string. The worker must terminate before success. The output limit is 2,048 characters.
- compute-wasm/1 accepts canonical base64 of a module with one exported run(i32) returning i32. The sole field x is signed i32. Only a bounded straight-line numeric subset is allowed. The binary has a fixed header, no imports, calls, loops, memory, mutable state or start function. See host.test.mjs for a complete binary. The digest covers the exact base64 string. All other Wasm ABIs are rejected.
- broker/1 resolves a granted named read operation. The operation must respect AbortSignal. The host abandons the response after three seconds or scope revocation. The host owns the endpoint, backend authorization and projection. A provider ignoring cancellation can keep operating after its result is discarded.

This tool does not implement OS isolation, a general browser sandbox for arbitrary scripts, or public-key verification of deployments. Only reviewed application sources, static loader functions and build infrastructure may execute natively.
