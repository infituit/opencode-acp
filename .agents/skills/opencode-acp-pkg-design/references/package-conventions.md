# Package Conventions

## Meaning Before Layout

A capability package owns an outcome and the details needed to produce it. Its consumers should not have to know the internal sequence, protocol, file layout, or implementation type to perform the promised operation.

For example, a content package can own embedded resource lookup and return original content. An HTTP host owns routes, response codes, headers, and rendering. A worker can consume the same content capability without pretending to be that HTTP host.

Do not rename `ApplicationHandler` to `ContentSource` while retaining server configuration, response writing, or host policy inside the capability. The responsibility, not just the word, must change. Likewise, moving ACP algorithms under a new directory without separating host orchestration does not establish a capability boundary.

## Predictable Names

| Role                     | TypeScript convention                                                                               | Boundary                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Primary capability       | A PascalCase domain/role name such as `ContentSource`, `ObjectStore`, or `TemplateRenderer`         | Named imports must remain meaningful without a package qualifier; no universal `IHandler` or `I` prefix |
| Cohesive sub-capability  | `ObjectReader`, `ObjectWriter`, or another meaningful role                                          | Introduce for a real consumer or cohesive split, not every method                                       |
| One class implementation | A domain-specific name such as `EmbeddedContentSource`                                              | Export only when construction or direct use needs it                                                    |
| Multiple implementations | Mechanism-qualified names such as `MemoryObjectStore` and `RemoteObjectStore`                       | Qualify the mechanism, not the first caller                                                             |
| Factory                  | `createContentSource`, `createMemoryObjectStore`, or the established domain-specific `create…` name | Use `new` for class construction; no mandatory duplicate factory                                        |
| Configuration            | A domain-named `…Config` or `…Options` type                                                         | No empty config or unused options for symmetry                                                          |
| Consumer field/parameter | A role name with the required interface or function type                                            | The declaration exposes the required capability                                                         |
| Operations and values    | camelCase, with verbs describing actual operations                                                  | Keep established domain vocabulary and unrelated names stable                                           |

These are defaults for new capabilities and approved convergence work, not permission to rename stable existing contracts. An ESM module may have a unified capability entry without exporting a generic `Handler` or adding a barrel file. Keep its public surface cohesive; do not add unrelated operations merely to obtain one entry object.

A class, closure-backed object, or standalone function can implement a capability. Choose based on the operations and state being encapsulated, not a universal class-first or function-first preference. Existing pure functions do not require an injected object for consistency. A genuine independently consumed capability can warrant an interface even with one implementation.

## Minimal Relationship Example

The example uses a closure-backed object to hide resource lookup. `EmbeddedFiles` represents an existing dependency, not a mandate to introduce a new filesystem framework.

```typescript
interface EmbeddedFiles {
    read(key: string): Promise<Uint8Array>
}

export interface ContentSource {
    read(key: string): Promise<Uint8Array>
}

export function createEmbeddedContentSource(files: EmbeddedFiles): ContentSource {
    return {
        read: (key) => files.read(key),
    }
}

class HelpWorker {
    constructor(private readonly content: ContentSource) {}

    readHelp(key: string): Promise<Uint8Array> {
        return this.content.read(key)
    }
}
```

An independent worker accepts `ContentSource`; it does not require the concrete implementation or inspect its files. The shared capability owns key lookup and lookup failure semantics. The worker owns what to do with the returned bytes. A real implementation must define key validation, absence, and ownership rather than relying on this relationship sketch to establish them.

For class-based implementations, use `class EmbeddedContentSource implements ContentSource`. For object/function construction, a declared return type, typed assignment, or `satisfies ContentSource` checks the relationship. Use the expression appropriate to the implementation, not redundant checks everywhere. `as ContentSource`, `as unknown as ContentSource`, and `any` do not establish conformance.

A concrete class returned by an existing constructor is compatible with abstract consumption. A selecting factory may return the contract; that does not make interface returns a universal constructor rule. Required operations must appear in consumer dependency types, not be recovered through casts or optional-method checks at operation time.

## Contracts Include Behavior

State relevant semantics instead of expecting callers to infer them:

- Are keys logical identifiers or arbitrary filesystem paths? Which inputs are rejected?
- Does not-found differ from `undefined`, an empty successful result, or a rejected promise?
- Does a collection mean one page or the complete promised set?
- Who owns returned arrays, message objects, streams, subscriptions, timers, or handles? Is a result a mutable alias, a copy, or a snapshot? TypeScript `readonly` alone does not prove runtime immutability.
- Which work is synchronous, awaited, queued, or allowed to outlive the call? When does a successful promise imply committed or persisted state?
- Where cancellation is required, which `AbortSignal` or existing cancellation contract applies, and how long must it stay valid? Do not add a signal to every pure function for symmetry.
- Which error identities or causes are preserved, and where are errors mapped to tool output or host responses? A `Promise<T>` does not encode its rejection semantics.
- What side effects, ordering, concurrency, reentrancy, retry, and per-session isolation assumptions matter? What remains unchanged after failure?

Specify only constraints relevant to the capability. Do not add every possible option or operation for hypothetical consumers. A host SDK context is not automatically the right capability parameter; expose the operations actually required where isolation is justified and approved.

## File Responsibilities, Not Mandatory Scaffolding

Small capabilities can keep the contract, implementation, construction, and operations together. Split when there is a real reason to navigate or change them independently:

- A capability-named `.ts` file for the contract, state, construction, and operations.
- Cohesive operation files when the domain justifies a split.
- Mechanism-specific files for genuinely different implementations.
- `types.ts` or `index.ts` only when a shared type surface or deliberate export entry is useful; do not move every interface into a generic type bucket.
- A client/protocol file and named request/response types only when external transport details actually exist.

Use explicit ESM imports and `import type` for type-only dependencies. A module's exported symbols are visible to importers; TypeScript interfaces and `private` declarations are not runtime input-validation or security boundaries. Keep host payloads and external data validated at the actual trust boundary.

Do not create empty `interfaces`, `factory`, `client`, `types`, or `options` files to satisfy a diagram. Do not expose a raw client and wire DTOs merely because they are convenient internal objects. Do not turn every capability directory into an npm package or change the published package exports to enforce an internal boundary.

## What Not to Copy From Examples

A mature package can demonstrate good boundary organization while retaining oversized interfaces, stale comments, unnecessary exports, global mutable dependencies, or host coupling. Extract useful conventions, not the whole package. Generic capabilities do not inherit external API-specific pagination, envelopes, authentication, or client layers without a matching requirement.

Current ACP code is evidence of actual dependencies and migration cost, not an exemption from the design requirements. Separate a stable contract that must remain compatible from an implementation defect that approved refactoring should remove.
