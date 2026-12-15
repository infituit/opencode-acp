import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

test("skill only protects a mixed message from compression when configured", async (t) => {
    const sandbox = await mkdtemp(join(tmpdir(), "acp-skill-protection-"))
    const keys = ["XDG_CONFIG_HOME", "OPENCODE_CONFIG_DIR"] as const
    const previous = keys.map((key) => process.env[key])
    for (const key of keys) process.env[key] = sandbox
    t.after(async () => {
        keys.forEach((key, index) => {
            if (previous[index] === undefined) delete process.env[key]
            else process.env[key] = previous[index]
        })
        await rm(sandbox, { recursive: true, force: true })
    })

    const { getConfig } = await import("../src/config")
    const { messageContainsProtectedTool } = await import("../src/compress/protected-content")
    const { fromV2SessionMessages } = await import("../src/v2/messages")
    const [mixed] = fromV2SessionMessages(
        [
            {
                id: "mixed",
                type: "assistant",
                content: [
                    { type: "tool", id: "a", name: "skill", input: {}, result: "instructions" },
                    { type: "tool", id: "b", name: "shell", input: {}, result: "output" },
                ],
            },
        ],
        "session",
    )
    const defaults = getConfig({ directory: sandbox })
    assert.deepEqual(defaults.compress.protectedTools, ["acp_compress"])
    assert.equal(messageContainsProtectedTool(mixed, defaults.compress.protectedTools), false)
    assert.ok(defaults.commands.protectedTools.includes("skill"))

    await writeFile(
        join(sandbox, "acp.json"),
        JSON.stringify({ compress: { protectedTools: ["skill"] } }),
    )
    const configured = getConfig({ directory: sandbox })
    assert.equal(messageContainsProtectedTool(mixed, configured.compress.protectedTools), true)
    assert.ok(configured.compress.protectedTools.includes("acp_compress"))
})
