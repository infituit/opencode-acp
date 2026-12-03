import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { handleContextCommand } from "../src/commands/context"
import { countTokens, countAllMessageTokens } from "../src/context-usage"
import { getConfig } from "../src/config"
import { Logger } from "../src/logger"
import { PromptStore } from "../src/prompts/store"
import { createSessionState, SessionStateRegistry } from "../src/state"
import { createSystemPromptHandler } from "../src/v2/hooks/system"
import { fromV2SessionMessages } from "../src/v2/messages"

test("context separates historical usage from pruned estimates and labels missing system observation", async () => {
    const logger = new Logger(false, "silent")
    const config = getConfig({ directory: process.cwd() })
    const state = createSessionState()
    const usage = { input: 141192, output: 0, reasoning: 128, cache: { read: 2688, write: 0 } }
    const messages = fromV2SessionMessages(
        [
            { id: "u", type: "user", text: "Task" },
            {
                id: "a",
                type: "assistant",
                tokens: usage,
                content: [{ type: "text", text: "REMOVED_HISTORY" }],
            },
            {
                id: "new",
                type: "assistant",
                content: [
                    { type: "text", text: "Visible" },
                    { type: "reasoning", text: "Current reasoning" },
                ],
            },
        ],
        "s",
    )
    state.prune.messages.byMessageId.set("a", { activeBlockIds: [1] } as any)
    const before = structuredClone(messages)
    let text = ""
    const client = {
        session: {
            synthetic: async (input: { text: string }) => {
                text = input.text
            },
        },
    }
    await handleContextCommand({ client, state, config, logger, sessionId: "s", messages })
    assert.match(text, /Estimated Session Context Breakdown/)
    assert.match(text, /Latest recorded provider usage \(historical; not the current estimate\)/)
    assert.match(text, /Input: 141192; cache read: 2688/)
    assert.match(text, /Output: 0; reasoning: 128/)
    assert.match(text, /System prompt estimate unavailable/)
    const expected = countAllMessageTokens(messages[0]) + countAllMessageTokens(messages[2])
    assert.ok(text.includes(`Current context: ~${expected} tokens`))
    state.systemPromptTokens = 17
    await handleContextCommand({ client, state, config, logger, sessionId: "s", messages })
    assert.ok(text.includes(`Current context: ~${expected + 17} tokens`))
    assert.doesNotMatch(text, /System prompt estimate unavailable/)
    assert.deepEqual(messages, before)
})

test("system hook observes actual text including ACP injection and refreshes without historical inference", async () => {
    const sandbox = await mkdtemp(join(tmpdir(), "acp-usage-system-"))
    try {
        const logger = new Logger(false, "silent")
        const config = getConfig({ directory: sandbox })
        const state = createSessionState()
        const registry = new SessionStateRegistry(logger, sandbox)
        registry.get = () => state
        const prompts = new PromptStore(logger, sandbox)
        const handler = createSystemPromptHandler(registry, logger, config, prompts)
        const input = { sessionID: "s", model: { limit: { context: 0 } } }
        const output = { system: ["Live actual system"] }
        await handler(input, output)
        assert.ok(output.system.join("\n").length > "Live actual system".length)
        assert.equal(state.systemPromptTokens, countTokens(output.system.join("\n")))
        const original = state.systemPromptTokens
        await handler(input, { system: ["Changed system ".repeat(100)] })
        assert.notEqual(state.systemPromptTokens, original)
        const current = state.systemPromptTokens
        await handler(input, { system: ["You are a title generator"] })
        assert.equal(state.systemPromptTokens, current)
        config.compress.permission = "deny"
        const denied = { system: ["No ACP injection"] }
        await handler(input, denied)
        assert.deepEqual(denied.system, ["No ACP injection"])
        assert.equal(state.systemPromptTokens, countTokens("No ACP injection"))
    } finally {
        await rm(sandbox, { recursive: true, force: true })
    }
})

test("context applies model reasoning overrides to a detached command projection", async () => {
    const logger = new Logger(false, "silent")
    const config = getConfig({ directory: process.cwd() })
    config.compress.reasoning = { drop: false, threshold: 0 }
    config.compress.providers = {
        provider: { models: { model: { reasoning: { drop: true, threshold: 0 } } } },
    }
    const state = createSessionState()
    const messages = fromV2SessionMessages(
        [
            { id: "u", type: "user", text: "Task" },
            {
                id: "compress",
                type: "assistant",
                content: [
                    { type: "reasoning", text: "Old thinking ".repeat(1000) },
                    { type: "tool", id: "call", name: "acp_compress", input: {}, result: "Done" },
                ],
            },
            {
                id: "next",
                type: "user",
                text: "Next",
                model: { providerID: "provider", id: "model" },
            },
        ],
        "s",
    )
    const before = structuredClone(messages)
    let text = ""
    const client = {
        session: {
            synthetic: async (input: { text: string }) => {
                text = input.text
            },
        },
    }
    const stripped = messages.map((message) => ({
        ...message,
        parts: message.parts.filter((part) => part.type !== "reasoning"),
    }))
    const expected = stripped.reduce((sum, message) => sum + countAllMessageTokens(message), 0)
    await handleContextCommand({ client, state, config, logger, sessionId: "s", messages })
    assert.ok(text.includes(`Current context: ~${expected} tokens`))
    assert.deepEqual(messages, before)
    config.compress.providers.provider.models!.model.reasoning!.drop = false
    await handleContextCommand({ client, state, config, logger, sessionId: "s", messages })
    assert.ok(!text.includes(`Current context: ~${expected} tokens`))
    assert.deepEqual(messages, before)
})
