import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { runInNewContext } from "node:vm"
import { z } from "zod"
import { getConfig } from "../src/config"
import { createCompressRangeTool } from "../src/compress/range"
import { validateArgs } from "../src/compress/range-utils"
import { clearSmartPlanSession } from "../src/compress/smart-plan"
import type { CompressRangeToolArgs, ToolFactoryContext } from "../src/compress/types"
import { Logger } from "../src/logger"
import { assignMessageRefs } from "../src/message-ids"
import { PromptStore } from "../src/prompts/store"
import { buildSystemPrompt } from "../src/prompts/system"
import { createSessionState, ensureSessionInitialized } from "../src/state"
import { configureNativeStateStorage } from "../src/state/persistence"
import { fromV2SessionMessages } from "../src/v2/messages"

const entry = (topic?: string) => ({
    startId: "m00001",
    endId: "m00001",
    summary: "PRIVATE_SUMMARY_BODY",
    ...(topic === undefined ? {} : { topic }),
})
const cases: Array<{ name: string; args: CompressRangeToolArgs; valid: boolean }> = [
    { name: "top-level fallback", args: { topic: "Fallback", content: [entry()] }, valid: true },
    {
        name: "entry-only topics",
        args: { content: [entry("First"), entry("Second")] },
        valid: true,
    },
    {
        name: "mixed fallback",
        args: { topic: "Fallback", content: [entry("Own"), entry()] },
        valid: true,
    },
    {
        name: "blank entry uses fallback",
        args: { topic: "Fallback", content: [entry(" \t\n")] },
        valid: true,
    },
    {
        name: "unused blank fallback",
        args: { topic: " \t\n", content: [entry("Own")] },
        valid: true,
    },
    { name: "missing topics", args: { content: [entry()] }, valid: false },
    { name: "blank fallback", args: { topic: " \t\n", content: [entry()] }, valid: false },
    { name: "blank entry", args: { content: [entry(" \t\n")] }, valid: false },
    {
        name: "both topics blank",
        args: { topic: " \t\n", content: [entry(" \t\n")] },
        valid: false,
    },
    {
        name: "partially missing batch topic",
        args: { content: [entry("Own"), entry()] },
        valid: false,
    },
]

async function fixture(t: TestContext) {
    const sandbox = await mkdtemp(join(tmpdir(), "acp-compress-topic-"))
    const keys = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "OPENCODE_CONFIG_DIR"] as const
    const previous = keys.map((key) => process.env[key])
    for (const key of keys) process.env[key] = sandbox
    const storage = new Map<string, unknown>()
    configureNativeStateStorage({
        get: async (key) => structuredClone(storage.get(key)),
        set: async (key, value) => {
            storage.set(key, structuredClone(value))
        },
    })
    const sessionID = "compress-topic"
    t.after(async () => {
        clearSmartPlanSession(sessionID)
        configureNativeStateStorage(undefined)
        keys.forEach((key, index) => {
            if (previous[index] === undefined) delete process.env[key]
            else process.env[key] = previous[index]
        })
        await rm(sandbox, { recursive: true, force: true })
    })
    const logger = new Logger(false, "info")
    const config = getConfig({ directory: sandbox })
    if (config.compress.images) config.compress.images.enabled = false
    config.qualityGate.enabled = false
    config.compress.smartPlanRequired = false
    config.compress.minCompressRange = 0
    config.compress.lastSegmentSoftBlock = false
    const history = [
        {
            id: "first",
            type: "assistant",
            content: [{ type: "text", text: "First evidence. ".repeat(100) }],
        },
        {
            id: "second",
            type: "assistant",
            content: [{ type: "text", text: "Second evidence. ".repeat(100) }],
        },
        { id: "current", type: "assistant", content: [] },
    ]
    const client = {
        session: {
            context: async () => history,
            get: async () => ({ id: sessionID }),
            synthetic: async () => {},
        },
    }
    const state = createSessionState()
    const messages = fromV2SessionMessages(history, sessionID)
    await ensureSessionInitialized(client, state, sessionID, logger, messages, config)
    assignMessageRefs(state, messages)
    const tool = createCompressRangeTool({
        client,
        registry: { get: () => state },
        logger,
        config,
        prompts: new PromptStore(logger, sandbox),
        assertPermission: async () => {},
    } as unknown as ToolFactoryContext)
    const context = { sessionID, messageID: "current", id: "topic-call" }
    return { sandbox, state, storage, tool, context }
}

// Validate the actual published JSON Schema with the already-installed Zod converter.
test("schema and runtime agree on fallback, entry, mixed and invalid topic shapes", async (t) => {
    const f = await fixture(t)
    const schema = z.fromJSONSchema(f.tool.input as z.core.JSONSchema.JSONSchema)
    for (const { name, args, valid } of cases) {
        assert.equal(schema.safeParse(args).success, valid, `schema: ${name}`)
        if (valid) assert.doesNotThrow(() => validateArgs(args), name)
        else assert.throws(() => validateArgs(args), /needs a topic/, name)
    }
    assert.equal(schema.safeParse({ topic: "Fallback", content: [] }).success, false)
    assert.throws(() => validateArgs({ topic: "Fallback", content: [] }), /non-empty array/)
})

for (const mode of ["fallback", "entry", "mixed"] as const) {
    test(`compress execution persists resolved ${mode} topics`, async (t) => {
        const f = await fixture(t)
        const refs = ["first", "second"].map((id) => f.state.messageIds.byRawId.get(id)!)
        const args = {
            ...(mode === "entry" ? {} : { topic: "Fallback" }),
            content: refs.map((ref, index) => ({
                ...entry(
                    mode === "entry" || (mode === "mixed" && index === 0) ? `Own ${index}` : " \t",
                ),
                startId: ref,
                endId: ref,
            })),
        }
        const result = await f.tool.execute(args as never, f.context as never)
        assert.match(JSON.stringify(result), /Compressed/)
        assert.deepEqual(
            [...f.state.prune.messages.blocksById.values()].map((block) => block.topic),
            mode === "entry"
                ? ["Own 0", "Own 1"]
                : mode === "mixed"
                  ? ["Own 0", "Fallback"]
                  : ["Fallback", "Fallback"],
        )
        assert.ok(f.storage.size > 0)
    })
}

test("topic rejections leave state unchanged and log only safe diagnostics to the daily sink", async (t) => {
    const f = await fixture(t)
    const before = structuredClone(f.state)
    const storedBefore = structuredClone(f.storage)
    for (const { args, valid } of cases) {
        if (valid) continue
        await assert.rejects(
            () => f.tool.execute(args as never, f.context as never),
            /needs a topic/,
        )
        assert.deepEqual(f.state, before)
        assert.deepEqual(f.storage, storedBefore)
    }
    const daily = join(f.sandbox, "opencode", "logs", "acp", "daily")
    const logs = (
        await Promise.all((await readdir(daily)).map((file) => readFile(join(daily, file), "utf8")))
    ).join("\n")
    const records = logs.split("\n").filter((line) => line.includes("Compress arguments rejected"))
    assert.equal(records.length, cases.filter((item) => !item.valid).length)
    assert.ok(
        records.every(
            (line) =>
                line.includes("WARN") &&
                line.includes("sessionId=compress-topic") &&
                line.includes("callId=topic-call"),
        ),
    )
    assert.match(records.at(-1)!, /content\[1\] needs a topic/)
    assert.doesNotMatch(
        records.join("\n"),
        /PRIVATE_SUMMARY_BODY|First evidence|Second evidence|Own/,
    )
})

test("system, tool and README compression examples satisfy the topic contract", async (t) => {
    const f = await fixture(t)
    const schema = z.fromJSONSchema(f.tool.input as z.core.JSONSchema.JSONSchema)
    const sources = [
        buildSystemPrompt(false),
        buildSystemPrompt(true),
        f.tool.description,
        await readFile(new URL("../README.md", import.meta.url), "utf8"),
    ]
    for (const source of sources) {
        const examples = [...source.matchAll(/acp_compress\((\{[\s\S]*?\})\)/g)]
        assert.ok(examples.length > 0)
        for (const [call] of examples) {
            const args = JSON.parse(runInNewContext(call, { acp_compress: JSON.stringify }))
            validateArgs(args)
            assert.equal(schema.safeParse(args).success, true, call)
        }
    }
})
