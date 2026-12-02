# Dependencies and Composition

## Connect Through Capabilities

A contract is useful when it describes a real consumer need and hides implementation decisions. Multiple backends are not the only reason: independent callers can share a stable capability while the implementation evolves. Conversely, an interface mechanically mirroring every concrete method does not establish a useful boundary.

Make the relationship explicit in three places:

1. Implementation: checked construction, a typed function signature, `implements`, or `satisfies` identifies the contract it fulfills.
2. Consumer: fields or parameters declare the required abstract capability.
3. Assembly: constructors or factories select implementations and inject them into consumers.

```typescript
// In an application-owned assembly location.
const source = createEmbeddedContentSource(embeddedFiles)
const httpAdapter = new HelpHttpAdapter(source) // Accepts ContentSource.
const worker = new HelpWorker(source) // Accepts ContentSource.
```

Assembly knows the concrete source; ordinary operations do not. Dependency injection means ordinary arguments, not a new container or registry. Where a function is the required capability, accept its function type directly rather than manufacturing a class around it.

## Unified Entry, Narrow Consumers

When a capability has cohesive read and write domains, its entrypoint can compose them:

```typescript
export interface ObjectReader {
    read(key: string, signal: AbortSignal): Promise<Uint8Array>
}

export interface ObjectWriter {
    write(key: string, data: Uint8Array, signal: AbortSignal): Promise<void>
}

export interface ObjectStore extends ObjectReader, ObjectWriter {}
```

A read-only consumer can accept `ObjectReader`; the full store still provides the capability's unified entry. Introduce subcontracts only when consumers or a genuine domain boundary justify them. If an operation is required, express that dependency at construction or compilation, not through `instanceof`, a cast, or `"operation" in value` inside the operation. Runtime validation at a real external boundary is different from discovering a hidden required capability.

## Parallel Implementation Versus Composition

| Situation                                                 | Approach                                                                                                                                                              | What stays stable                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| A different storage mechanism fulfills the same operation | A parallel implementation                                                                                                                                             | Contract and operation consumers                                                     |
| Existing operations need a coherent policy around them    | A composition accepting and implementing the capability                                                                                                               | Underlying implementations and operation consumers                                   |
| The required operation's meaning or result changes        | Prefer compatible additive extension; use an in-place migration only with explicit approval of the migration and its compatibility scope, subject to applicable rules | Existing signatures for additive extension; unrelated APIs for an approved migration |

Do not force incompatible behavior under one interface to avoid a contract change. Optional properties are not a substitute for a required capability, and a concrete-returning constructor is not evidence that consumers must depend on its concrete return type.

## Worked Composition: Tenant-Scoped Object Access

Assume an object capability provides `read` and `write`, while an application layer owns tenant identity and namespace policy. An application-private composition depends on the object contract and a narrow injected resolver, and implements the same object contract outward.

```typescript
interface TenantResolver {
    resolve(signal: AbortSignal): Promise<string>
}

class TenantObjectStore implements ObjectStore {
    constructor(
        private readonly inner: ObjectStore,
        private readonly resolver: TenantResolver,
    ) {}

    async read(key: string, signal: AbortSignal): Promise<Uint8Array> {
        const scopedKey = await this.resolveKey(key, signal)
        return this.inner.read(scopedKey, signal)
    }

    async write(key: string, data: Uint8Array, signal: AbortSignal): Promise<void> {
        const scopedKey = await this.resolveKey(key, signal)
        await this.inner.write(scopedKey, data, signal)
    }

    private async resolveKey(key: string, signal: AbortSignal): Promise<string> {
        const tenant = await this.resolver.resolve(signal)
        return validateAndScopeKey(tenant, key)
    }
}
```

`validateAndScopeKey` stands for the application's required validation and namespace mapping, not an already implemented helper. The sketch does not prove isolation. Both operations resolve, validate, scope, and delegate with the same signal. Do not resolve the current tenant only at construction or store mutable request identity on a shared instance.

- An empty or invalid tenant fails before delegation; never silently fall back to an unscoped operation.
- Reads and writes use one consistent mapping. Respect the underlying key grammar and confinement guarantees; concatenation or encoding alone does not prove isolation.
- Preserve result, error identity, cancellation, and ownership semantics unless an explicit policy says otherwise.
- The composition owns tenant policy. The underlying implementation continues owning storage and protocol details.

Assembly chooses `new MemoryObjectStore()` or `new DiskObjectStore(root)`, wraps it with `new TenantObjectStore(base, resolver)`, and injects the result as `ObjectStore`. Existing concrete-returning constructors remain valid. Callers continue expressing logical operations without per-caller tenant branches.

A future audit layer can likewise accept and implement `ObjectStore`. Do not build it before needed. When requested, choose the order deliberately: outside the tenant layer it can observe logical keys and rejected attempts; inside it observes accepted operations after namespace mapping. Same signatures do not make those orders behaviorally equivalent.

This is a self-contained composition example, not a requirement to add tenancy to ACP. In ACP, use the actual owning policy and per-session lifetime. Never move a mutable current session into shared construction merely because the example uses an object wrapper.

## Avoid False Abstractions

- Do not make callers select, unwrap, cast, or inspect the backend to use a required capability.
- Do not add one type whose name or mode switches between unrelated responsibilities when separate implementations would make responsibilities explicit.
- Do not create subpackages, alternate implementations, global configuration, or test adapters to demonstrate extensibility.
- Do not move application policy into a shared capability merely because its wrapper implements a shared interface.
- Do not prescribe client or protocol DTO layers for content lookup, pure calculation, or other capabilities without an external protocol.
- Do not reject an independent contract solely because only one implementation is needed. Real consumers and implementation isolation are sufficient evidence; hypothetical future backends are not.
