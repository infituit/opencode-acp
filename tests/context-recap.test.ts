import assert from "node:assert/strict"
import { test } from "node:test"
import { z } from "zod"
import { createAcpContextRecapToolV2 } from "../src/compress/recap"
import type { ToolFactoryContext } from "../src/compress/types"
import { createSessionState, type CompressionBlock } from "../src/state"

function fixture() {
    const state = createSessionState()
    const messages = state.prune.messages
    for (const id of [5, 2, 3]) {
        const active = id !== 3
        if (active) messages.activeBlockIds.add(id)
        messages.blocksById.set(id, {
            blockId: id,
            active,
            topic: `Topic ${id}`,
            summary: `Summary ${id}: ${"x".repeat(250)} end`,
            effectiveMessageIds: ["first"],
        } as CompressionBlock)
    }
    const tool = createAcpContextRecapToolV2({
        registry: { get: () => state },
        prompts: { reload() {} },
    } as unknown as ToolFactoryContext)
    const schema = z.fromJSONSchema(tool.input as z.core.JSONSchema.JSONSchema)
    const execute = async (args: Record<string, unknown>) => {
        const result = await tool.execute(args as never, { sessionID: "recap" } as never)
        assert.equal(typeof result.content, "string")
        return result.content as string
    }
    return { messages, schema, execute }
}

test("recap accepts listed block refs and legacy IDs without changing compression state", async () => {
    const { messages, schema, execute } = fixture()
    const before = structuredClone(messages)
    assert.ok(schema.safeParse({}).success)
    const list = await execute({})
    const refs = [...list.matchAll(/^(b\d+) \|/gm)].map((match) => match[1])
    assert.deepEqual(refs, ["b2", "b5"])
    assert.doesNotMatch(list, /Summary 3| end/)
    const expected = await execute({ blockId: 5 })
    assert.match(expected, /Summary 5: x+ end/)
    for (const blockId of [refs[1], 5, "5", " B5 "]) {
        assert.ok(schema.safeParse({ blockId }).success, `schema: ${blockId}`)
        assert.equal(await execute({ blockId }), expected)
    }
    assert.match(list, /acp_context_recap\(\{ blockId: "b2" \}\)/)
    assert.deepEqual(messages, before)
})

test("recap rejects malformed IDs instead of listing summaries", async () => {
    const { schema, execute } = fixture()
    for (const blockId of ["m00005", "b0", "b05", "5x", "", " ", -1, 0, 1.5, null, true, [5]]) {
        assert.equal(schema.safeParse({ blockId }).success, false, `schema: ${blockId}`)
        assert.match(await execute({ blockId }), /^Error: Invalid block ID/)
    }
})

test("recap preserves missing, inactive and empty session responses", async () => {
    const { messages, execute } = fixture()
    assert.equal(await execute({ blockId: "b9" }), "Block b9 not found. Active blocks: b2, b5")
    assert.match(await execute({ blockId: "b3" }), /^Block b3 is inactive/)
    messages.activeBlockIds.clear()
    assert.equal(await execute({}), "No active compression blocks.")
    assert.equal(await execute({ blockId: "b5" }), "No active compression blocks.")
})
