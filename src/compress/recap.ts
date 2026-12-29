import type {
    Info as V2ToolInfo,
    ToolContext as V2ToolContext,
} from "@opencode/plugin/promise/tool"
import type { CompressionBlock } from "../state/types"
import { parseBlockIdArg } from "./decompress-logic"
import { type ToolFactoryContext, resolveToolContext } from "./types"

function formatCoverage(block: CompressionBlock): string {
    const count = block.effectiveMessageIds?.length || 0
    return count > 0 ? `${count} message${count !== 1 ? "s" : ""}` : "—"
}

const RECAP_TOOL_DESCRIPTION = `Read-only retrieval of compression block summaries.

Call this tool to re-fetch a specific block's summary without decompressing the full original content. Useful when a past compress tool call's summary has scrolled out of context or was truncated by the provider.

Args:
- blockId: use the block reference as listed, e.g., acp_context_recap({ blockId: "b5" }). Numeric IDs (5 or "5") are also accepted. Omit blockId to list all active blocks with brief info.`

export function createAcpContextRecapToolV2(factoryCtx: ToolFactoryContext): V2ToolInfo {
    factoryCtx.prompts.reload()

    return {
        name: "acp_context_recap",
        description: RECAP_TOOL_DESCRIPTION,
        input: {
            type: "object",
            properties: {
                blockId: {
                    anyOf: [
                        { type: "string", pattern: "^\\s*[bB]?[1-9]\\d*\\s*$" },
                        { type: "integer", minimum: 1 },
                    ],
                    description:
                        'Block reference (e.g., "b5"). Also accepts 5 or "5". Omit to list active blocks.',
                },
            },
            additionalProperties: false,
        },
        async execute(input, toolCtx: V2ToolContext) {
            const ctx = resolveToolContext(factoryCtx, toolCtx.sessionID)
            let blockId: number | undefined
            if (input && typeof input === "object" && "blockId" in input) {
                const raw = input.blockId
                const id = typeof raw === "string" ? parseBlockIdArg(raw) : raw
                if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) {
                    return { content: 'Error: Invalid block ID. Use a block reference like "b5".' }
                }
                blockId = id
            }
            const msgState = ctx.state.prune.messages
            if (msgState.activeBlockIds.size === 0) {
                return { content: "No active compression blocks." }
            }

            const sortedActiveIds = () => Array.from(msgState.activeBlockIds).sort((a, b) => a - b)
            if (blockId !== undefined) {
                const block = msgState.blocksById.get(blockId)
                if (!block) {
                    const refs = sortedActiveIds().map((id) => `b${id}`)
                    return {
                        content: `Block b${blockId} not found. Active blocks: ${refs.join(", ")}`,
                    }
                }
                if (!block.active) {
                    return {
                        content: `Block b${blockId} is inactive (deactivated by GC or nested compression).`,
                    }
                }
                const range = formatCoverage(block)
                return {
                    content: `[Compressed conversation section]\n${block.summary}\n\n[Block b${blockId} | ${range} | topic: "${block.topic || "(none)"}"]`,
                }
            }

            const activeIds = sortedActiveIds()
            const lines: string[] = [`Active compression blocks (${activeIds.length}):`]
            for (const id of activeIds) {
                const block = msgState.blocksById.get(id)
                if (!block || !block.active) continue
                const range = formatCoverage(block)
                const summaryPreview = block.summary.slice(0, 200)
                lines.push(`\nb${id} | ${range} | "${block.topic || "(none)"}"`)
                lines.push(`  ${summaryPreview}${block.summary.length > 200 ? "..." : ""}`)
            }
            lines.push(
                `\nGet a full summary, e.g., acp_context_recap({ blockId: "b${activeIds[0]}" })`,
            )
            return { content: lines.join("\n") }
        },
    }
}
