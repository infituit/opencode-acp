import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { Logger } from "../src/logger"
import { createSessionState, SessionStateRegistry } from "../src/state/state"
import { buildCompressionTimingKey } from "../src/compress/timing"
import { rebuildCompressionState } from "../src/state/rebuild"
import { getConfig } from "../src/config"
import { fromV2SessionMessages } from "../src/v2/messages"
import { createEventHandler } from "../src/v2/hooks/event"
import {
    configureNativeStateStorage,
    loadSessionState,
    snapshotSessionState,
} from "../src/state/persistence"

const client = { session: { get: async () => ({}) } }

function fixture(t: TestContext) {
    const rows = new Map<string, unknown>()
    const reads: string[] = []
    const writes: string[] = []
    const storage = {
        async get(key: string): Promise<unknown> {
            reads.push(key)
            return structuredClone(rows.get(key))
        },
        async set(key: string, value: unknown): Promise<void> {
            writes.push(key)
            rows.set(key, structuredClone(value))
        },
    }
    configureNativeStateStorage(storage)
    t.after(() => configureNativeStateStorage(undefined))
    const logger = new Logger(false, "silent")
    const registry = new SessionStateRegistry(logger)
    const seed = (sessionId: string) => {
        const state = createSessionState()
        state.sessionId = sessionId
        state.stats.totalPruneTokens = 123
        state.messageIds.byRawId.set("raw-message", "m00042")
        state.messageIds.byRef.set("m00042", "raw-message")
        state.messageIds.nextRef = 43
        state.stickyTruncations["call-original"] = "frozen output"
        rows.set(`sessions/${sessionId}`, snapshotSessionState(state))
    }
    const seedBlock = (sessionId: string) => {
        const state = createSessionState()
        state.sessionId = sessionId
        const config = getConfig({ directory: "/tmp/opencode" })
        const history = fromV2SessionMessages(
            [
                { id: "prompt", type: "user", text: "Inspect." },
                { id: "old", type: "assistant", content: [{ type: "text", text: "Old content." }] },
                {
                    id: "compress-message",
                    type: "assistant",
                    content: [
                        {
                            type: "tool",
                            id: "compress-call",
                            name: "acp_compress",
                            state: {
                                status: "completed",
                                input: {
                                    content: [
                                        { startId: "m00002", endId: "m00002", summary: "Summary." },
                                    ],
                                },
                                output: "Compressed.",
                            },
                        },
                    ],
                },
            ],
            sessionId,
        )
        assert.equal(rebuildCompressionState(state, history, config, logger), 1)
        rows.set(`sessions/${sessionId}`, snapshotSessionState(state))
    }
    return { rows, reads, writes, storage, logger, registry, seed, seedBlock }
}

function deferred() {
    let release!: () => void
    const promise = new Promise<void>((resolve) => {
        release = resolve
    })
    return { promise, release }
}

test("native read failures reject without pretending the session is absent", async (t) => {
    const f = fixture(t)
    const failure = new Error("synthetic read failure")
    f.storage.get = async () => {
        throw failure
    }
    await assert.rejects(loadSessionState("unreadable", f.logger), (error) => error === failure)
    assert.deepEqual(f.writes, [])
})

test("an absent native record still initializes a new session", async (t) => {
    const f = fixture(t)
    assert.equal(await loadSessionState("new", f.logger), null)
    const state = await f.registry.getOrCreate(client, "new", [])
    assert.equal(state.sessionId, "new")
    assert.equal(f.registry.get("new"), state)
    assert.equal(state.prune.messages.blocksById.size, 0)
    assert.deepEqual(f.writes, [])
})

test("concurrent callers wait for one complete initialization", async (t) => {
    const f = fixture(t)
    f.seed("shared")
    const entered = deferred()
    const blocked = deferred()
    const get = f.storage.get
    f.storage.get = async (key) => {
        entered.release()
        await blocked.promise
        return get(key)
    }
    const first = f.registry.getOrCreate(client, "shared", [])
    await entered.promise
    let secondCompleted = false
    const second = f.registry.getOrCreate(client, "shared", []).then((state) => {
        secondCompleted = true
        return state
    })
    await Promise.resolve()
    assert.equal(secondCompleted, false)
    assert.equal(f.registry.get("shared"), undefined)
    assert.equal(f.registry.size, 0)
    assert.deepEqual(f.registry.all(), [])
    blocked.release()
    const [a, b] = await Promise.all([first, second])
    assert.equal(a, b)
    assert.equal(a.compressionTiming, f.registry.compressionTiming)
    assert.equal(a.stats.totalPruneTokens, 123)
    assert.equal(a.messageIds.byRawId.get("raw-message"), "m00042")
    assert.equal(a.messageIds.nextRef, 43)
    assert.equal(a.stickyTruncations["call-original"], "frozen output")
    assert.deepEqual(f.reads, ["sessions/shared"])
    assert.deepEqual(f.writes, ["sessions/shared"])
    assert.equal(await f.registry.getOrCreate(client, "shared", []), a)
    assert.equal(f.reads.length, 1)
})

test("failed shared initialization is not cached and the next request retries", async (t) => {
    const f = fixture(t)
    f.seed("retry")
    const before = structuredClone(f.rows.get("sessions/retry"))
    const entered = deferred()
    const blocked = deferred()
    const get = f.storage.get
    let attempts = 0
    f.storage.get = async (key) => {
        if (++attempts === 1) {
            entered.release()
            await blocked.promise
            throw new Error("synthetic read failure")
        }
        return get(key)
    }
    const first = f.registry.getOrCreate(client, "retry", [])
    await entered.promise
    const second = f.registry.getOrCreate(client, "retry", [])
    const failures = [first, second].map((result) =>
        assert.rejects(result, /synthetic read failure/),
    )
    blocked.release()
    await Promise.all(failures)
    assert.equal(f.registry.get("retry"), undefined)
    assert.equal(f.registry.size, 0)
    assert.deepEqual(f.writes, [])
    assert.deepEqual(f.rows.get("sessions/retry"), before)
    const state = await f.registry.getOrCreate(client, "retry", [])
    assert.equal(attempts, 2)
    assert.equal(state.stats.totalPruneTokens, 123)
    assert.equal(f.registry.get("retry"), state)
})

test("a failed initialization save also leaves the session retryable", async (t) => {
    const f = fixture(t)
    f.seed("write-retry")
    const set = f.storage.set
    let fail = true
    f.storage.set = async (key, value) => {
        if (fail) throw new Error("synthetic write failure")
        return set(key, value)
    }
    await assert.rejects(
        f.registry.getOrCreate(client, "write-retry", []),
        /synthetic write failure/,
    )
    assert.equal(f.registry.get("write-retry"), undefined)
    fail = false
    const state = await f.registry.getOrCreate(client, "write-retry", [])
    assert.equal(state.stats.totalPruneTokens, 123)
    assert.equal(f.reads.length, 2)
})

test("completion during the initialization save is attached before publishing the state", async (t) => {
    const f = fixture(t)
    f.seedBlock("timing-race")
    const entered = deferred()
    const blocked = deferred()
    const set = f.storage.set
    let attempts = 0
    f.storage.set = async (key, value) => {
        if (++attempts === 1) {
            entered.release()
            await blocked.promise
        }
        await set(key, value)
    }
    const initializing = f.registry.getOrCreate(client, "timing-race", [])
    await entered.promise
    await createEventHandler(
        f.registry,
        f.logger,
    )({
        event: {
            type: "message.part.updated",
            properties: {
                part: {
                    type: "tool",
                    tool: "acp_compress",
                    messageID: "compress-message",
                    callID: "compress-call",
                    state: { status: "completed", time: { start: 100, end: 556 } },
                },
            },
        },
    })
    blocked.release()
    const state = await initializing
    assert.equal(state.prune.messages.blocksById.get(1)?.durationMs, 456)
    assert.equal(
        (await loadSessionState("timing-race", f.logger))?.prune.messages?.blocksById["1"]
            .durationMs,
        456,
    )
    assert.equal(f.registry.compressionTiming.pendingByCallId.size, 0)
})

test("failed initialization preserves pending timing for a successful retry", async (t) => {
    const f = fixture(t)
    f.seedBlock("timing-retry")
    const key = buildCompressionTimingKey("compress-message", "compress-call")
    f.registry.compressionTiming.pendingByCallId.set(key, {
        messageId: "compress-message",
        callId: "compress-call",
        durationMs: 456,
    })
    const set = f.storage.set
    let fail = true
    f.storage.set = async (key, value) => {
        if (fail) throw new Error("synthetic timing write failure")
        await set(key, value)
    }
    await assert.rejects(
        f.registry.getOrCreate(client, "timing-retry", []),
        /synthetic timing write failure/,
    )
    assert.equal(f.registry.compressionTiming.pendingByCallId.get(key)?.durationMs, 456)
    fail = false
    const state = await f.registry.getOrCreate(client, "timing-retry", [])
    assert.equal(state.prune.messages.blocksById.get(1)?.durationMs, 456)
    assert.equal(
        (await loadSessionState("timing-retry", f.logger))?.prune.messages?.blocksById["1"]
            .durationMs,
        456,
    )
    assert.equal(f.registry.compressionTiming.pendingByCallId.size, 0)
})

test("a failed follow-up timing save preserves the completion event for retry", async (t) => {
    const f = fixture(t)
    f.seedBlock("timing-follow-up")
    const key = buildCompressionTimingKey("compress-message", "compress-call")
    const set = f.storage.set
    let attempts = 0
    f.storage.set = async (record, value) => {
        if (++attempts === 1) {
            f.registry.compressionTiming.pendingByCallId.set(key, {
                messageId: "compress-message",
                callId: "compress-call",
                durationMs: 456,
            })
        } else if (attempts === 2) {
            throw new Error("synthetic follow-up failure")
        }
        await set(record, value)
    }
    await assert.rejects(
        f.registry.getOrCreate(client, "timing-follow-up", []),
        /synthetic follow-up failure/,
    )
    assert.equal(f.registry.get("timing-follow-up"), undefined)
    assert.equal(f.registry.compressionTiming.pendingByCallId.get(key)?.durationMs, 456)
    const state = await f.registry.getOrCreate(client, "timing-follow-up", [])
    assert.equal(state.prune.messages.blocksById.get(1)?.durationMs, 456)
    assert.equal(f.registry.compressionTiming.pendingByCallId.size, 0)
})

test("newer timing arriving during a follow-up save is not consumed prematurely", async (t) => {
    const f = fixture(t)
    f.seedBlock("timing-newer")
    const handler = createEventHandler(f.registry, f.logger)
    const complete = (duration: number) =>
        handler({
            event: {
                type: "message.part.updated",
                properties: {
                    part: {
                        type: "tool",
                        tool: "acp_compress",
                        messageID: "compress-message",
                        callID: "compress-call",
                        state: { status: "completed", time: { start: 0, end: duration } },
                    },
                },
            },
        })
    const set = f.storage.set
    let attempts = 0
    f.storage.set = async (key, value) => {
        if (++attempts === 1) await complete(456)
        else if (attempts === 2) await complete(789)
        await set(key, value)
    }
    const state = await f.registry.getOrCreate(client, "timing-newer", [])
    assert.equal(state.prune.messages.blocksById.get(1)?.durationMs, 789)
    assert.equal(
        (await loadSessionState("timing-newer", f.logger))?.prune.messages?.blocksById["1"]
            .durationMs,
        789,
    )
    assert.equal(f.registry.compressionTiming.pendingByCallId.size, 0)
})

test("initializing one session does not block another session", async (t) => {
    const f = fixture(t)
    const entered = deferred()
    const blocked = deferred()
    const get = f.storage.get
    f.storage.get = async (key) => {
        if (key === "sessions/slow") {
            entered.release()
            await blocked.promise
        }
        return get(key)
    }
    const slow = f.registry.getOrCreate(client, "slow", [])
    await entered.promise
    const fast = await f.registry.getOrCreate(client, "fast", [])
    assert.equal(fast.sessionId, "fast")
    assert.equal(f.registry.get("slow"), undefined)
    blocked.release()
    assert.equal((await slow).sessionId, "slow")
})

test("invalidation retires pending initialization without evicting its replacement", async (t) => {
    const f = fixture(t)
    f.seed("recovered")
    const entered = deferred()
    const blocked = deferred()
    const get = f.storage.get
    let attempts = 0
    f.storage.get = async (key) => {
        const value = await get(key)
        if (++attempts === 1) {
            entered.release()
            await blocked.promise
        }
        return value
    }
    const old = f.registry.getOrCreate(client, "recovered", [])
    await entered.promise
    f.registry.invalidate("recovered")
    const current = await f.registry.getOrCreate(client, "recovered", [])
    const rejected = assert.rejects(
        old,
        /replaced by fork recovery|invalidated during initialization/,
    )
    blocked.release()
    await rejected
    assert.equal(f.registry.get("recovered"), current)
    assert.deepEqual(f.writes, ["sessions/recovered"])
})
