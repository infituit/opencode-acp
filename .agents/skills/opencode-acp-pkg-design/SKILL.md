---
name: opencode-acp-pkg-design
description: Use when designing, implementing, extending, or refactoring an independent TypeScript package capability in opencode-acp, especially capability contracts, hidden implementation details, typed dependencies, same-contract composition, assembly, or changes spanning a contract and its consumers. Also use when planning convergence of existing packages toward these design requirements. Not for ordinary local edits, generic TypeScript syntax, or third-party API protocol details alone.
---

# Independent Package Design

## Purpose

Build capabilities that callers can use without reconstructing their implementation. Use abstraction to connect layers, encapsulation to isolate changes, and consistent conventions to make both local and end-to-end changes understandable.

Success is not a tidy directory or the fewest changed files. Implementation changes should stay local where possible; necessary contract changes should have a discoverable, complete impact path. Here, a package is a cohesive capability implemented by one or more ESM modules, not necessarily a separately published npm package.

## Start From the Consumer and Local Evidence

1. Identify the real consumer, required outcome, inputs, outputs, and current behavior. State the capability without naming its first host or underlying technology.
2. Inspect applicable project rules, actual callers and assembly, and 2-3 comparable implementations. Use Codegraph for current structure and relationships. Prefer mature adapter conventions for capability boundaries, unified entrypoints, and hidden clients; do not endorse an entire legacy package or copy its defects.
3. Distinguish mandatory rules, target design requirements, and current examples. Existing code can reveal migration impact without satisfying this skill. Do not weaken the requirements to preserve a deficient implementation, or silently rename contracts and rewrite constructors for uniformity. Disclose conflicts and obtain approval for the affected departure.
4. Apply the conventions below to the actual task, not to an imagined future platform. The bundled examples are self-contained; they require no access to another repository.
5. For existing packages, identify concrete gaps between current and target relationships. Plan coherent refactoring rounds with the affected contracts, implementations, assembly, consumers, compatibility constraints, and checks. Implement approved rounds; loading this skill is not authorization for repository-wide migration. Do not turn unchanged code into a permanent exception or bundle unrelated cleanup into a round.

## Workflow

### 1. Name the capability and its boundary

Write one sentence describing what the package provides and one describing what remains with its consumers. A package may own a domain; independence does not require business-free utilities. Application-specific policy belongs in its owning application layer, even when it implements a shared contract.

Separate capability from delivery: reading content does not imply HTTP routing or rendering. Implementation-specific configuration must not make a neutral capability depend on its first application host. In ACP, follow [the V2 integration boundary](../../../docs/developer/v2-boundary.md): `src/v2/` owns OpenCode integration and request orchestration; the capability modules own the operations themselves. That document describes a convergence target, not evidence that every current dependency already conforms.

### 2. Define the contract before its implementation

For a new independent capability boundary, define a domain-named interface or function type expressing what consumers need. ESM named imports do not provide Go's package-qualified naming context: use meaningful names such as `ContentSource`, not a universal `IHandler` or `Handler`. Define only required operations. If needed, compose cohesive subcontracts and let consumers accept the smallest capability they need. Existing pure functions can already provide the right contract; neither classes nor functions are mandatory for every capability.

Specify result meaning, absence, errors, cancellation lifetime, resource ownership, mutation, and side effects where relevant. Returning a client, filesystem, or protocol response and making callers perform the real operation is not encapsulation.

Read [Package Conventions](references/package-conventions.md) for naming, public surface, contract semantics, and file responsibilities.

### 3. Hide details and connect dependencies explicitly

Implement the contract with a class, closure-backed object, or function appropriate to the capability. Keep state and helpers private unless consumers need them. Express implementation-to-contract relationships through typed construction, function signatures, `implements`, or `satisfies`; a type assertion is not a conformance check.

Consumers hold abstract capabilities. Constructors and assembly may know concrete types; concrete-returning constructors are valid. Centralize implementation selection and composition in the appropriate assembly location, without requiring a registry, DI framework, global singleton, or mode switch. `src/v2/plugin.ts` owns host-level assembly, not every internal construction decision.

For external protocols, isolate transport requests and responses behind the capability boundary and reuse the established client. A package without an external protocol does not need a synthetic client layer.

### 4. Choose the smallest justified extension

- **Implementation change:** preserve the capability and keep the change inside its implementation.
- **Parallel implementation:** implement the existing contract for a genuinely required alternative mechanism.
- **Composition:** depend on an existing capability, add one coherent responsibility, and implement the same contract outward where semantics remain compatible.
- **Contract change:** prefer compatible additive extension for stable contracts. Feature approval alone does not authorize replacing a stable signature. If an in-place migration is necessary, obtain explicit approval of that migration and its compatibility scope, subject to applicable rules, then update the affected chain. Required capabilities remain explicit dependencies, not concrete assertions or optional-method discovery.

Read [Dependencies and Composition](references/dependencies-and-composition.md) when adding an implementation, injecting dependencies, or layering policy. No speculative second implementation or mock is required to justify a real capability boundary. Conversely, an interface with no consumer need or isolation benefit is not useful by itself.

### 5. Check locality and traceability

Explain one relevant implementation change and, when the requirement affects the contract, its end-to-end route. Identify the actual consumers, contract, implementations, compositions, and assembly locations; do not stop at “find references.”

Read [Change Traceability](references/change-traceability.md) for a worked contract migration and impact checklist. Trace structural implementations and indirect dependencies, and verify behavioral compatibility as well as signatures. Include ACP's affected tool/command outputs, prompts, configuration, persisted state, message references, and block IDs when those contracts change; do not assume internal TypeScript visibility makes them safe to break.

### 6. Implement and verify through the owned surface

Preserve existing names, behavior, and unrelated signatures unless their migration is authorized. Use project-owned error, cancellation, logging, and configuration conventions where applicable. Run `npm run typecheck` for changed TypeScript contracts, `npm run build` when build/export integration is affected, targeted Prettier checks, and meaningful existing behavior checks or requirement-grounded scenarios. Inspect `package.json` and the affected scope for actual checks; do not invent an `npm test` script or a validation framework.

Do not claim that structural compatibility proves cancellation, session isolation, stream lifetime, ordering, or completeness. Verify through the owned surface and report checks actually performed.

## Delivery

Keep the explanation proportional to the change. Report:

- **Capability and boundary:** what is provided and what stays outside.
- **Contract and relationships:** entrypoint, relevant semantics, implementations, dependency types, and assembly.
- **Change path:** what stays local, what must change together, and why; for convergence work, the concrete gaps and proposed or completed rounds.
- **Conventions and departures:** local evidence, any approved deviation, and unresolved decisions.
- **Verification:** checks actually performed and remaining limits.

Do not generate a permanent architecture document or repeat this entire checklist in a small implementation report. Keep proposed refactoring work in the requested plan, issue, or conversation rather than presenting it as current architecture.

## Avoid

| Temptation                                                                      | Better decision                                                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Put host-specific routing/configuration in a shared capability                  | Keep delivery in the host and expose the required capability              |
| Add an interface but require concrete dependencies in consumers                 | Connect consumers and implementations through the actual contract         |
| Force every constructor to return an interface                                  | Inspect consumer dependencies; preserve valid concrete returns            |
| Put all capabilities in one giant interface                                     | Compose cohesive subcontracts; keep unrelated domains separate            |
| Add switches, `instanceof`, casts, or optional-method probes at every call site | Select and compose centrally; make required capabilities explicit         |
| Avoid all cross-layer changes to protect the abstraction                        | Migrate an approved contract along its explicit dependency chain          |
| Copy a mature provider's entire layout                                          | Reuse its conventions, not unnecessary protocol layers or legacy defects  |
| Treat existing coupling as the design standard                                  | Identify the gap and plan approved convergence without unrelated rewrites |

## Companion Boundaries

This skill guides construction and evolution, not a second architecture approval process.

- Root and scoped `AGENTS.md` own applicable constraints. This skill supplies the package design workflow; current implementation examples do not override its target requirements.
- [V2 integration boundary](../../../docs/developer/v2-boundary.md) owns ACP's integration/capability split and separately scoped convergence. Do not add another host or V1 compatibility path to demonstrate independence.
- Use the OpenCode plugin guidance and official V2 documentation for host API contracts, and Context7 for other third-party APIs when applicable. Protocol-only changes do not need this workflow.
- Follow existing domain terminology and disclose names that imply incorrect ownership; the naming defaults do not authorize renaming established terms.
- Use `scoped-agentsmd` when a requested deliverable is a subtree-specific rules file, not as a replacement for package design.

## Evaluation

`evals/evals.json` contains self-contained capability, composition, contract-migration, naming-transfer, unnecessary-abstraction, single-implementation, approval-boundary, and legacy-convergence scenarios. They need no originating repository code. Store execution outputs and review artifacts outside the repository. Static validation of the scenarios is not an agent evaluation result.
