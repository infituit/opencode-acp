# Change Locality and Traceability

## Two Equal Success Criteria

- **Locality:** changes to implementation details do not force unrelated consumers to understand or adapt to them.
- **Traceability:** a necessary capability change has an explicit route through contracts, implementations, compositions, assembly, and consumers.

End-to-end changes are not inherently design failures. A needless cross-layer change, or an inability to determine the affected chain, is a failure. Do not promise that good abstraction eliminates contract migration.

## Follow Both Directions

Start at a real operation and trace:

`consumer -> required contract -> implementation -> delegated capability`

Then follow assembly to determine which implementations and compositions are selected. From a changed contract, enumerate all implementations, wrappers, injected consumers, and callers of the affected operation.

Use Codegraph, semantic references, implementation declarations, typed factory/constructor signatures, and call graphs. Check structural implementations without `implements`, object literals, closures, composed interfaces, inferred factory returns, and adapters too. Type-only imports and barrel re-exports can hide the relationship from a text search. A compiler and reference index are complementary: neither proves all semantic relationships by itself.

Record a compact impact map with actual symbols or locations. Do not replace it with a directory inventory or “search all usages.” Keep calls and typed dependencies explicit rather than introducing string dispatch, global discovery, or casts.

## Worked Change: Bytes to a Caller-Owned Stream

Prefer compatible additive extension for a stable contract. Approval to support streaming alone does not authorize replacing an existing signature. This example assumes explicit approval of the in-place signature migration and its compatibility scope, with applicable project and scoped rules satisfied. Without that approval, retain the stable operation and propose a compatible streaming capability instead, declared as a required typed dependency for its consumers.

The explicitly approved migration changes:

```typescript
interface ObjectReader {
    read(key: string, signal: AbortSignal): Promise<Uint8Array>
}
```

into:

```typescript
import type { Readable } from "node:stream"

interface ObjectReader {
    read(key: string, signal: AbortSignal): Promise<Readable>
}
```

The affected graph includes `MemoryObjectStore`, `RemoteObjectStore`, `TenantObjectStore` and `CachedObjectStore` wrapping `ObjectReader`, application assembly, an HTTP adapter, and a worker. The change is contract-wide; do not keep the old dependency and discover optional `stream` methods through concrete types. The Node stream is illustrative, not a requirement to replace ACP's current APIs or mix Node and Web stream types without an explicit boundary.

### Agree on the behavioral contract

- A successful open transfers a readable stream to the caller, including for empty content. Promise resolution means the stream opened, not that consumption completed.
- The caller owns consumption and cleanup: reach completion or destroy the stream on cancellation, early exit, or failure, respecting the chosen stream's lifecycle. Do not translate Go's `Close` into an assumed `Readable.close()` method.
- Opening rejection leaves no owned stream; the implementation cleans up partially acquired resources.
- Consumption can fail after opening succeeds, including after partial content. Preserve useful error identity/cause and define how cleanup failures interact with the primary failure.
- The signal and any linked cancellation subscription remain effective during consumption. Do not abort an internally created controller or detach required listeners merely because the factory promise resolved. Release listeners/resources when the stream lifecycle ends.
- Specify byte chunk expectations, mutation/snapshot guarantees, and backpressure. Returning a stream after fully buffering an unbounded source does not fulfill an incremental-consumption requirement.

### Assign Each Necessary Change

| Role                | Required adaptation                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ObjectReader`      | Define the new result, lifetime, cancellation, chunk, and error contract                                                                                          |
| `MemoryObjectStore` | Return independent reader state over stable content; preserve snapshot/mutation guarantees                                                                        |
| `RemoteObjectStore` | Transfer or adapt the remote body instead of eagerly buffering; preserve cancellation, backpressure, and late errors; clean up rejected responses                 |
| `TenantObjectStore` | Keep resolving and validating before delegation; do not consume or destroy the returned stream prematurely                                                        |
| `CachedObjectStore` | Give each hit an independent stream; define miss population without silently restoring eager buffering; publish only complete valid entries                       |
| Assembly            | Verify selected implementations and composition order still satisfy the contract; avoid unrelated constructor migrations                                          |
| HTTP adapter        | Keep cancellation effective during copying, clean up on client disconnect and failure, and distinguish opening errors from failures after committing the response |
| Worker              | Consume incrementally, handle late errors and cancellation, and clean up promptly per operation rather than accumulating live streams                             |

If cache storage cannot support the required streaming behavior, explain that concrete obstacle and agree on a compatible adaptation. Do not silently disable promised caching, cache partial content as complete, or introduce an unapproved cache subsystem.

### Verify the Chain, Not Just the Signature

Typecheck the affected graph, including structural implementations and wrappers. Then check resource lifetime, cancellation before and during reading, late errors, early consumer exit, independent concurrent readers, complete-cache publication, and tenant delegation through applicable behavior checks.

A type check identifies a result mismatch. It does not identify a stream destroyed too early or a partial cache entry advertised as complete. Do not invent a test framework or claim unperformed checks passed.

Preserve unrelated names, constructors, backends, and operations. Plan coherent migration or compatibility steps appropriate to the actual release boundary; do not invent rollout machinery for an in-process change.

## ACP Convergence and Compatibility

For an existing ACP package that does not meet the design requirements:

1. Identify the actual consumer, missing contract or leaked implementation detail, and the owning boundary. Cite concrete symbols and relationships, not a general “legacy code” label.
2. Separate implementation defects from compatibility-sensitive contracts. Include tools, command output, prompts, configuration, persisted state, message refs, and block IDs where affected.
3. Propose the smallest coherent rounds that reach the target. State each round's entrypoint, dependency changes, assembly, consumers, preserved behavior, verification, and any required approval. Do not stop at documenting the gap indefinitely when the user has authorized its repair.
4. Implement the approved scope and inspect its whole affected chain. Do not preserve a global dependency or host leak merely because current code uses it, and do not use the target to justify unrelated migration.

Follow `docs/developer/v2-boundary.md` for the integration/capability split. In a hooks-relocation-only round, preserve handler bodies and execution order as that document requires; a deeper capability refactor belongs in a separately scoped round. New wrapper order and failure behavior require semantic checks, even if the resulting declarations look equivalent.

## Review Questions

1. What change is being isolated, and what contract remains stable?
2. If the contract changes, which implementations, compositions, assembly points, and consumers must follow?
3. Can a reader follow those relationships directly from declarations and construction?
4. Are wrappers still substitutable in result, isolation, error, resource, and cancellation semantics?
5. Which checks prove signatures, and which prove behavior?
6. For convergence, which concrete gap does this round remove without breaking unapproved contracts?

More layers or interfaces are not evidence of success. Clear change responsibility and discoverable links are.
