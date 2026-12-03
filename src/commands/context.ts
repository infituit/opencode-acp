/**
 * ACP Context Command
 * Estimates current content separately from historical provider-reported usage.
 * Assistant estimates include visible reasoning; system estimates come only from
 * the live system hook, never from subtracting historical request totals.
 */

import type { Logger } from "../logger"
import type { SessionState, WithParts } from "../state"
import { sendIgnoredMessage } from "../ui/notification"
import { formatTokenCount } from "../ui/utils"
import { isMessageCompacted } from "../state/utils"
import { countAllMessageTokens, getCurrentParams, getLatestProviderUsage } from "../context-usage"
import { DEFAULT_COMPRESS_REASONING, type PluginConfig } from "../config"
import { applyCompressOverrides } from "../messages/inject/utils"
import { getRequestInput } from "../messages/query"
import { dropCompressReasoning } from "../messages/reasoning-strip"
import { prune } from "../messages/prune"
import { hideConsumedCompressCalls } from "../compress/hide-consumed"
import type { ToolPart } from "../state/message-types"

export interface ContextCommandContext {
    client: any
    config: PluginConfig
    state: SessionState
    logger: Logger
    sessionId: string
    messages: WithParts[]
}

interface TokenBreakdown {
    system: number
    user: number
    assistant: number
    tools: number
    toolCount: number
    toolsInContextCount: number
    prunedTokens: number
    prunedToolCount: number
    prunedMessageCount: number
    total: number
}

function analyzeTokens(
    state: SessionState,
    messages: WithParts[],
    visible: WithParts[],
): TokenBreakdown {
    const breakdown: TokenBreakdown = {
        system: 0,
        user: 0,
        assistant: 0,
        tools: 0,
        toolCount: 0,
        toolsInContextCount: 0,
        prunedTokens: state.stats.totalPruneTokens,
        prunedToolCount: 0,
        prunedMessageCount: 0,
        total: 0,
    }

    breakdown.system = state.systemPromptTokens ?? 0
    const allToolIds = new Set<string>()
    const activeToolIds = new Set<string>()
    const prunedToolIds = new Set<string>()
    const allMessageIds = new Set<string>()

    for (const msg of messages) {
        allMessageIds.add(msg.info.id)
        const parts = Array.isArray(msg.parts) ? msg.parts : []
        const isCompacted = isMessageCompacted(state, msg)
        const pruneEntry = state.prune.messages.byMessageId.get(msg.info.id)
        const isMessagePruned = !!pruneEntry && pruneEntry.activeBlockIds.length > 0

        for (const part of parts) {
            if (part.type === "tool") {
                const toolPart = part as ToolPart
                if (toolPart.callID) {
                    allToolIds.add(toolPart.callID)
                    if (!isCompacted) {
                        activeToolIds.add(toolPart.callID)
                    }
                    if (isMessagePruned) {
                        prunedToolIds.add(toolPart.callID)
                    }
                }
            }
        }
    }
    for (const msg of visible) {
        const tokens = countAllMessageTokens(msg)
        const tools = Math.min(
            tokens,
            countAllMessageTokens({
                ...msg,
                parts: msg.parts.filter((part) => part.type === "tool"),
            }),
        )
        breakdown.tools += tools
        if (msg.info.role === "user") breakdown.user += tokens - tools
        else breakdown.assistant += tokens - tools
    }

    const toolsInContextCount = [...activeToolIds].filter((id) => !prunedToolIds.has(id)).length

    let prunedMessageCount = 0
    for (const [id, entry] of state.prune.messages.byMessageId) {
        if (allMessageIds.has(id) && entry.activeBlockIds.length > 0) {
            prunedMessageCount++
        }
    }

    breakdown.toolCount = allToolIds.size
    breakdown.toolsInContextCount = toolsInContextCount
    breakdown.prunedToolCount = prunedToolIds.size
    breakdown.prunedMessageCount = prunedMessageCount

    breakdown.total = breakdown.system + breakdown.user + breakdown.assistant + breakdown.tools

    return breakdown
}

function createBar(value: number, maxValue: number, width: number, char: string = "█"): string {
    if (maxValue === 0) return ""
    const filled = Math.round((value / maxValue) * width)
    const bar = char.repeat(Math.max(0, filled))
    return bar
}

function formatContextMessage(breakdown: TokenBreakdown): string {
    const lines: string[] = []
    const barWidth = 30

    const toolsLabel = `Tools (${breakdown.toolsInContextCount})`

    const categories = [
        { label: "System", value: breakdown.system, char: "█" },
        { label: "User", value: breakdown.user, char: "▓" },
        { label: "Assistant", value: breakdown.assistant, char: "▒" },
        { label: toolsLabel, value: breakdown.tools, char: "░" },
    ] as const

    const maxLabelLen = Math.max(...categories.map((c) => c.label.length))

    lines.push("╭───────────────────────────────────────────────────────────╮")
    lines.push("│                  ACP Context Analysis                     │")
    lines.push("╰───────────────────────────────────────────────────────────╯")
    lines.push("")
    lines.push("Estimated Session Context Breakdown:")
    lines.push("─".repeat(60))
    lines.push("")

    for (const cat of categories) {
        const bar = createBar(cat.value, breakdown.total, barWidth, cat.char)
        const percentage =
            breakdown.total > 0 ? ((cat.value / breakdown.total) * 100).toFixed(1) : "0.0"
        const labelWithPct = `${cat.label.padEnd(maxLabelLen)} ${percentage.padStart(5)}% `
        const valueStr = formatTokenCount(cat.value).padStart(13)
        lines.push(`${labelWithPct}│${bar.padEnd(barWidth)}│${valueStr}`)
    }

    lines.push("")
    lines.push("─".repeat(60))
    lines.push("")

    lines.push("Summary:")

    if (breakdown.prunedTokens > 0) {
        const withoutPruning = breakdown.total + breakdown.prunedTokens
        const pruned = []
        if (breakdown.prunedToolCount > 0) pruned.push(`${breakdown.prunedToolCount} tools`)
        if (breakdown.prunedMessageCount > 0)
            pruned.push(`${breakdown.prunedMessageCount} messages`)
        lines.push(
            `  Pruned:          ${pruned.join(", ")} (~${formatTokenCount(breakdown.prunedTokens)})`,
        )
        lines.push(`  Current context: ~${formatTokenCount(breakdown.total)}`)
        lines.push(`  Without ACP:     ~${formatTokenCount(withoutPruning)}`)
    } else {
        lines.push(`  Current context: ~${formatTokenCount(breakdown.total)}`)
    }

    lines.push("")

    return lines.join("\n")
}

export async function handleContextCommand(ctx: ContextCommandContext): Promise<void> {
    const { client, state, config, logger, sessionId, messages } = ctx

    // Isolate the view: pruning replaces arrays, while historical usage remains
    // on the raw messages for the separate provider report.
    const visible = messages.map((message) => ({ ...message }))
    const requestModel = (
        getRequestInput(messages)?.info as
            { model?: { providerID?: string; modelID?: string } } | undefined
    )?.model
    const reasoning = applyCompressOverrides(
        config,
        requestModel?.providerID ?? state.modelProviderID,
        requestModel?.modelID ?? state.modelID,
    ).compress.reasoning
    if (reasoning?.drop !== false) {
        dropCompressReasoning(visible, reasoning?.threshold ?? DEFAULT_COMPRESS_REASONING.threshold)
    }
    prune(state, logger, config, visible)
    hideConsumedCompressCalls(state, visible)
    const breakdown = analyzeTokens(state, messages, visible)

    const usage = getLatestProviderUsage(messages)
    const historical = usage
        ? [
              "Latest recorded provider usage (historical; not the current estimate):",
              `  Message: ${usage.messageId}`,
              `  Input: ${usage.tokens.input}; cache read: ${usage.tokens.cache.read}; cache write: ${usage.tokens.cache.write}`,
              `  Output: ${usage.tokens.output}; reasoning: ${usage.tokens.reasoning}`,
          ].join("\n")
        : "Latest recorded provider usage: unavailable."
    const systemNote =
        state.systemPromptTokens === undefined
            ? "System prompt estimate unavailable until the live system hook runs.\n"
            : ""
    const message = formatContextMessage(breakdown) + "\n" + systemNote + historical

    const params = getCurrentParams(state, messages, logger)
    await sendIgnoredMessage(client, sessionId, message, params, logger)
}
