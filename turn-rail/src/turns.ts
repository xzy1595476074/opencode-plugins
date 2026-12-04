/**
 * A message shape shared by the synced transcript and the user-message
 * outline fetched from the server. Only the fields the rail reads are typed,
 * so it can hold both user and assistant messages.
 */
export type RailMessage = {
  readonly id: string
  readonly type: string
  readonly text?: string
  readonly time?: { readonly created?: number }
  readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}

/** One navigable user turn. `number` is 1-based and follows transcript order. */
export type Turn = {
  readonly id: string
  readonly number: number
  readonly prompt: string
  readonly response: string
  readonly created: number
}

/** Collapse runs of whitespace so previews stay on their allotted lines. */
export function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/** Cut at `limit` characters, with an ellipsis only when something was cut. */
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`
}

/**
 * Merge message groups by id and sort them the way the transcript reads.
 * Later groups win, so a live synced message replaces a fetched outline row
 * for the same id.
 */
export function mergeMessages(...groups: ReadonlyArray<ReadonlyArray<RailMessage>>): RailMessage[] {
  const byID = new Map<string, RailMessage>()

  for (const group of groups) {
    for (const message of group) byID.set(message.id, message)
  }

  return [...byID.values()].sort((left, right) => {
    const time = (left.time?.created ?? 0) - (right.time?.created ?? 0)
    if (time !== 0) return time
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  })
}

/**
 * Turn every visible user message into one rail item. The assistant text
 * between two user prompts becomes the response preview; messages after a
 * revert boundary are hidden, exactly as the transcript hides them.
 */
export function buildTurns(messages: readonly RailMessage[], revertMessageID?: string): Turn[] {
  const visible = revertMessageID ? messages.filter((message) => message.id < revertMessageID) : messages

  // One pass: a user message starts a turn, and assistant text after it fills
  // that turn's response until the next user message begins. This stays linear
  // even for sessions with thousands of turns.
  const drafts: Array<{ id: string; prompt: string; response: string; created: number }> = []

  for (const message of visible) {
    if (message.type === "user") {
      drafts.push({
        id: message.id,
        prompt: collapse(message.text ?? ""),
        response: "",
        created: message.time?.created ?? 0,
      })
      continue
    }

    const last = drafts.at(-1)
    if (!last || message.type !== "assistant" || !message.content) continue

    for (const part of message.content) {
      if (part.type !== "text" || !part.text) continue
      last.response += last.response === "" ? part.text : ` ${part.text}`
    }
  }

  return drafts.map((draft, index) => ({
    id: draft.id,
    number: index + 1,
    prompt: draft.prompt,
    response: clip(collapse(draft.response), 180),
    created: draft.created,
  }))
}
