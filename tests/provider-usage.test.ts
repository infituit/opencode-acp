import assert from "node:assert/strict"
import { test } from "node:test"
import {
    countAllMessageTokens,
    getCurrentTokenUsage,
    getCurrentTokenUsageAsync,
    getLatestProviderUsage,
} from "../src/context-usage"
import { fromV2SessionMessages, toV2RequestMessages } from "../src/v2/messages"
import { createSessionState } from "../src/state"
import { estimateWireTokens, enforceContextBudget } from "../src/messages/enforce-budget"
import { getConfig } from "../src/config"
import { Logger } from "../src/logger"
import { isContextOverLimits } from "../src/messages/inject/utils"

const usage = { input: 141192, output: 395, reasoning: 128, cache: { read: 2688, write: 0 } }
function fixture(tokens: unknown = usage) {
    return fromV2SessionMessages(
        [
            { id: "user", type: "user", text: "Inspect the history." },
            {
                id: "assistant",
                type: "assistant",
                tokens,
                content: [
                    { type: "reasoning", text: "Visible reasoning." },
                    { type: "text", text: "Short answer." },
                    {
                        type: "tool",
                        id: "tool",
                        name: "read",
                        input: { path: "file" },
                        result: "Result 中文",
                    },
                ],
            },
            { id: "next", type: "user", text: "Continue." },
        ],
        "provider-usage",
    )
}
const count = (messages: ReturnType<typeof fixture>) =>
    messages.reduce((sum, message) => sum + countAllMessageTokens(message), 0)

test("V2 preserves detached provider usage including zero, cache-only and reasoning-only reports", () => {
    const messages = fixture()
    assert.deepEqual(messages[1].info.tokens, usage)
    assert.notEqual(messages[1].info.tokens, usage)
    assert.notEqual((messages[1].info.tokens as typeof usage).cache, usage.cache)
    const latest = getLatestProviderUsage(messages)!
    assert.equal(latest.messageId, "assistant")
    assert.deepEqual(latest.tokens, usage)
    latest.tokens.cache.read = 0
    assert.equal((messages[1].info.tokens as typeof usage).cache.read, 2688)
    const cached = { input: 0, output: 0, reasoning: 0, cache: { read: 300, write: 5 } }
    assert.deepEqual(getLatestProviderUsage(fixture(cached))?.tokens, cached)
    const reasoning = { ...cached, reasoning: 20, cache: { read: 0, write: 0 } }
    assert.deepEqual(getLatestProviderUsage(fixture(reasoning))?.tokens, reasoning)
    const zero = { ...reasoning, reasoning: 0 }
    assert.deepEqual(getLatestProviderUsage(fixture(zero))?.tokens, zero)
    const older = fixture()[1]
    const newer = fixture(zero)[1]
    newer.info.id = "zero"
    assert.deepEqual(getLatestProviderUsage([older, newer, fixture(null)[1]]), {
        messageId: "zero",
        tokens: zero,
    })
})

test("missing and invalid provider usage cannot contaminate current counts", () => {
    for (const tokens of [
        null,
        {},
        { input: 1 },
        { ...usage, input: NaN },
        { ...usage, output: Infinity },
        { ...usage, reasoning: -1 },
        { ...usage, cache: { read: "10", write: 0 } },
    ]) {
        const messages = fixture(tokens)
        assert.equal(getLatestProviderUsage(messages), undefined)
        assert.equal(messages[1].info.tokens, undefined)
        assert.equal(getCurrentTokenUsage(createSessionState(), messages), count(messages))
    }
    const input = [{ id: "u", type: "user", text: "Prompt", tokens: usage }]
    assert.equal(getLatestProviderUsage(fromV2SessionMessages(input, "s")), undefined)
    assert.deepEqual(input[0].tokens, usage)
})

test("latest provider report skips tokenless steps rather than summing cumulative prompts", () => {
    const messages = fixture()
    const older = structuredClone(messages[1])
    older.info.id = "older"
    const aborted = fixture(null)[1]
    aborted.info.id = "aborted"
    messages.unshift(older)
    messages.push(aborted)
    assert.deepEqual(getLatestProviderUsage(messages), { messageId: "assistant", tokens: usage })
})

test("projection counts follow pruning, injection and content changes without altering history", async () => {
    const messages = fixture()
    const state = createSessionState()
    const verify = async () => {
        const expected = count(messages)
        assert.equal(getCurrentTokenUsage(state, messages), expected)
        assert.equal(await getCurrentTokenUsageAsync(state, messages), expected)
        assert.deepEqual(getLatestProviderUsage(messages)?.tokens, usage)
        return expected
    }
    const before = await verify()
    messages[1].parts = [{ type: "text", text: "Summary" }]
    assert.ok((await verify()) < before)
    messages.push(...fixture(null).slice(0, 1))
    const injected = await verify()
    messages[1].parts[0].text = "Changed content 中文 ".repeat(100)
    assert.ok((await verify()) > injected)
    state.lastCompaction = Date.now() + 1
    await verify()
    assert.ok(toV2RequestMessages(messages).every((message) => !("tokens" in (message as object))))
})

test("past usage cannot trigger limits or unnecessary emergency truncation", async () => {
    const messages = fixture()
    const state = createSessionState()
    state.systemPromptTokens = 37
    const expected = count(messages)
    const config = getConfig({ directory: process.cwd() })
    config.compress.summaryBuffer = false
    config.compress.maxContextLimit = expected + 10
    config.compress.minContextLimit = expected + 5
    config.compress.completionReserveTokens = 0
    state.modelContextLimit = expected + 38
    assert.equal(estimateWireTokens(state, messages), expected + 37)
    const limits = await isContextOverLimits(config, state, undefined, undefined, messages)
    assert.equal(limits.currentTokens, expected)
    assert.equal(limits.overMaxLimit, false)
    assert.equal(limits.overMinLimit, false)
    const before = structuredClone(messages)
    const result = enforceContextBudget(state, config, new Logger(false, "silent"), messages)!
    assert.equal(result.estimatedTokens, expected + 37)
    assert.equal(result.applied, false)
    assert.deepEqual(messages, before)
})

test("fresh oversized content remains over max after a failed compress tool call", async () => {
    const messages = fixture()
    messages[1].parts = [
        {
            type: "tool",
            tool: "acp_compress",
            callID: "failed",
            state: { status: "error", input: {}, error: "Failed" },
        },
    ]
    messages[2].parts = [{ type: "text", text: "Fresh content ".repeat(1000) }]
    const config = getConfig({ directory: process.cwd() })
    config.compress.summaryBuffer = false
    config.compress.maxContextLimit = 100
    config.compress.minContextLimit = 50
    const limits = await isContextOverLimits(
        config,
        createSessionState(),
        undefined,
        undefined,
        messages,
    )
    assert.ok(limits.currentTokens > 100)
    assert.equal(limits.overMaxLimit, true)
    assert.equal(limits.overMinLimit, true)
})
