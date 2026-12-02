|IMPORTANT: Prefer retrieval-led reasoning over pre-training-led reasoning
|Required Tools:codegraph (code structure, call paths, impact)|context7 (3rd-party docs)|sequential-thinking (decisions)
|Language Policy:Chinese for Q&A|English for code/docs/tech discussions
|Compression Rule:Follow .agents/skills/scoped-agentsmd/references/AGENTS-compression-guide.md (pipe-index format, concise, no prose/code blocks)
|Scope:repo-root
|Overview:opencode-acp is a TypeScript ESM OpenCode V2 server plugin for model-driven Active Context Pruning|package:@infituit/opencode-acp|runtime:Node.js|package-manager:npm
|Structure:./:{src,scripts,docs,support-files,.agents,.github,package.json,tsconfig.json,tsup.config.ts,acp.schema.json}
|Where to look:plugin entry:src/index.ts→src/v2/plugin.ts|V2 message conversion:src/v2/messages.ts|hook handlers:src/v2/hooks.ts,src/v2/hooks/|configuration:src/config.ts,src/config-validation.ts|logging:src/logger.ts
|Where to look:compression:src/compress|message pipeline:src/messages|session state:src/state|prompt rendering:src/prompts|slash commands:src/commands|GC:src/gc
|Where to look:package verification:scripts/verify-package.mjs|prompt preview:scripts/print.ts,scripts/README.md|user docs:README.md,acp.schema.json|research:docs/paper|images:docs/assets|release:docs/developer/release.md,support-files/changelog
|Architecture:OpenCode V2→src/index.ts→AcpV2Plugin.setup→context hook and tool/command transforms→message conversion, pruning and prompt injection→compress/decompress→per-session state persisted via ctx.storage
|Architecture:compression pipeline:{raw messages→T1 capture→T2 distill→T3 condense}|GC is a last-resort safety net, not the primary context strategy
|V2 convergence:docs/developer/v2-boundary.md|target:src/v2 owns host integration and request orchestration;capability algorithms stay outside|hooks target:src/v2/hooks.ts,src/v2/hooks/|converge incrementally in separately scoped rounds;target layout is not current-state evidence
|State:session state is per-session and persisted under OpenCode data storage|message refs and compression block IDs are compatibility-sensitive
|Config:ACP-owned acp.json(c):global→OPENCODE_CONFIG_DIR→project .opencode|later layers override earlier layers|loaded in plugin setup; restart OpenCode after ACP config changes|do not infer OpenCode config reload behavior from ACP config
|Compatibility:opencode-acp 2.x targets OpenCode >=2.1.4 <3 and the V2 plugin API|do not add OpenCode 1.x compatibility paths, dual entries, or legacy-state adapters unless the request explicitly changes this contract|treat V1 docs and code paths as migration input only
|Conventions:before changes inspect the owning module and at least one analogous implementation|prefer existing helpers and narrow changes|do not silently choose materially different behavior
|Conventions:preserve exported API, persisted state, message-ref/block-ID, prompt, and configuration compatibility unless the request explicitly changes the contract|use official https://opencode.ai/v2/docs for OpenCode V2 behavior, not V1 docs
|Conventions:TypeScript strict mode|ESM imports|format with Prettier
|Anti-patterns:no speculative abstractions or dependencies|no parallel compression/state/conversion paths|no hand-editing generated dist output|no unrelated refactor or formatting churn
|Commands:npm run typecheck|npm run build|npm run format:check|npm run check:package|npm run acp -- --list
|Verification:check changed paths and git diff|run the smallest relevant command set|report known failures without masking or rewriting them
|Skills:independent capability design, extension, contract migration or convergence planning→.agents/skills/opencode-acp-pkg-design/SKILL.md|scoped subtree AGENTS.md→.agents/skills/scoped-agentsmd/SKILL.md|project-specific reusable workflows belong under .agents/skills|generic language guidance is supplementary, not a replacement for local contracts
