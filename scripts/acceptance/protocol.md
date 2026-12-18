# Application interaction 1.0 candidate

This is an experimental, opt-in contract for trusted applications. A host supplies discovery, authorization and optional confirmation callbacks at mount. It owns the resulting AppInstance until unmount. AppInstance.interaction is the only capability handed to an unprivileged consumer. An opaque instance identifier is informational and is scoped to the host realm. It is never a credential. Keep one capability per client session.

## Public messages

- Call observe() to obtain protocol "1.0", instanceId, a monotonically increasing revision, page, content and actions. During transition or after disposal page is null, content is empty and actions is empty. Content maps approved block IDs to bounded JSON records chosen by the publisher. Never forward arbitrary state, credentials, HTML, forms or source records. Treat all text as untrusted data.
- Each action has an id, non-empty description, effect (read, ui or write), and an object inputSchema. Use a lower-case letter followed by up to 63 lower-case letters, digits or underscores. Fields support string, finite number, integer or boolean, optional description and enum. Declare required keys and additionalProperties false. Nested parameters are unsupported.
- Invoke with {id, revision, input}. Use the revision of the observed actions. Success returns {ok:true,value}. Failure returns {ok:false,code}. Unavailable means no active surface. Stale means reobserve. Denied includes undiscoverable actions, rejected policy and missing write confirmation. Invalid_input indicates schema failure. Busy means an invocation is outstanding. Failed denotes a handler error. Outcome_unknown means an effect may have occurred across an invalidation. Reobserve and reconcile with the source before any further decision. Never automatically retry a write.
- subscribe(listener) returns an unsubscribe callback. The listener receives revision numbers. Changes may coalesce within a microtask. Read a fresh snapshot to obtain current content. Consumers of the earlier experimental version should feature-detect subscription. If a listener throws, it is detached. No durable event replay is promised.
- Disposal stops new calls and aborts the current signal. A handler must observe cancellation. A pending remote write may still complete. Reconnect through a new mount. Changes to the major version require explicit negotiation. Consumers should ignore unknown optional output fields.

## Trusted block integration

The root of a trusted block carries data-block-id. Dispatch a bubbling pw:publish CustomEvent on this root with mutable detail containing content and actions. Each entry is {descriptor,handler}. The handler accepts validated input and an AbortSignal. Publish the same handlers used by the human interface. The host must explicitly allow each block ID with allowBlock. The event synchronously supplies detail.release when accepted. Release before publishing replacement state and on component teardown. IDs of simultaneously exposed actions must be unique within an application. Route changes invalidate old revisions. This event is local to the renderer and does not cross the model boundary. Name checks cannot isolate hostile scripts.

## MCP host

Use createMcpToolAdapter on a single instance. Bind tools/list to listTools(), retain the revision for that client and pass it to callTool with the unmodified arguments. A refresh invalidates the client’s previous listing. The accompanying SDK host publishes pwapp://instance/snapshot as JSON through resources/list and resources/read, and sends tools/list_changed notifications. End access when the instance is disposed. Authenticate and bind external clients separately before using any network transport. The SDK example uses only a linked in-process transport. The model and MCP SDK are outside the runtime.

## Conformance limits

See surface.dom.test.ts for allowed and rejected projections, enum validation, revision changes and disposal. Router tests cover non-consuming address observation. This candidate lacks negotiated version exchange, portable enforcement of publisher trust, private-field policies, transactional write receipts and a durable subscription protocol.

## Optional result publication

Trusted handlers may accept a third argument, onCommit. A handler may register one synchronous callback with onCommit before returning. This stages the local presentation of a completed operation. The host validates and copies the JSON result, checks that the original scope is still valid and then invokes the callback once. Publication may itself change the visible revision. The returned value describes the completed operation, and clients must observe again for the current view. An invalidated invocation cannot publish a staged view. If publication throws the result is outcome_unknown. Do not use publication to authorize or initiate a backend write. This extension does not change the 1.0 wire format. Older handlers accepting two arguments remain valid.
