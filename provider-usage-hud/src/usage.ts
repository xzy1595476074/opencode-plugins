export type UsageMeter = {
  readonly percent: number
  readonly limited: boolean
  readonly resetsAt: number
}

export type UsageGo = {
  readonly rolling: UsageMeter
  readonly weekly: UsageMeter
  readonly monthly: UsageMeter
}

export type UsageWorkspace = {
  readonly id: string
  readonly name?: string
  readonly usageURL: string
}

export type UsageLimits = {
  readonly workspace: UsageWorkspace
  readonly go?: UsageGo
  readonly budgets?: readonly unknown[]
}

export type WindowID = "rolling" | "weekly" | "monthly"
export type GoalMap = Record<WindowID, number | null>
export type FillLevel = "brand" | "warn" | "error"
export type StatusLevel = "success" | "warning" | "danger"

/**
 * The API reports a cumulative percentage, not a daily history. A local
 * baseline captured on the first observation of the local day (or after a
 * reset) lets the card show the part added today.
 */
export type TodayInfo = {
  readonly percent: number
  readonly baselineAt: number
  readonly reset: boolean
}

/** Where the current day sits in a weekly/monthly quota period. */
export type DayPosition = {
  readonly percent: number
  readonly day: number
  readonly days: number
}

export const WINDOW_IDS: readonly WindowID[] = ["rolling", "weekly", "monthly"]

/** The provider's percentage windows are divided into 7 and 30 shares. */
export const WINDOW_SEGMENTS: Record<WindowID, number> = {
  rolling: 0,
  weekly: 7,
  monthly: 30,
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * DSH marks today at the end of its share of the quota period rather than at
 * the fraction of time elapsed. The period starts `days` before `resetsAt`;
 * day 1 covers the first 24 hours, so the marker lands on a cell boundary.
 */
export function dayQuotaPosition(resetsAt: number, days: number, now = Date.now()): DayPosition | null {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return null
  if (!Number.isFinite(days) || days <= 0) return null

  const periodMs = days * 86_400_000
  const elapsed = clamp(now - (resetsAt - periodMs), 0, periodMs)
  const day = clamp(Math.floor(elapsed / 86_400_000) + 1, 1, days)

  return { percent: (day / days) * 100, day, days }
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "—"
  const rounded = Math.round(value * 10) / 10
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`
}

export function formatGoal(value: number | null): string | null {
  return value === null || !Number.isFinite(value) ? null : formatPercent(value)
}

/** Filled shares of a 7/30-part bar, e.g. 35% of 7 => 2.5. */
export function shareValue(percent: number, count: number): string {
  const filled = (clamp(percent, 0, 100) / 100) * count
  return `${filled.toFixed(1)} / ${count}`
}

export function meterOf(go: UsageGo, id: WindowID): UsageMeter {
  return go[id]
}

export function levelOf(meter: UsageMeter, goal: number | null): FillLevel {
  if (meter.limited || meter.percent >= 100) return "error"
  if (goal !== null && goal > 0 && meter.percent >= goal) return "warn"
  return "brand"
}

/** The header dot uses the worst state across every OpenCode Go window. */
export function statusOf(go: UsageGo, goals: GoalMap): StatusLevel {
  let level: StatusLevel = "success"

  for (const id of WINDOW_IDS) {
    const value = levelOf(go[id], goals[id])
    if (value === "error") return "danger"
    if (value === "warn") level = "warning"
  }

  return level
}

export function formatDuration(ms: number, zh: boolean): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  const parts: string[] = []

  if (days > 0) parts.push(zh ? `${days} 天` : `${days}d`)
  if (hours > 0) parts.push(zh ? `${hours} 小时` : `${hours}h`)
  if (days === 0 && rest > 0) parts.push(zh ? `${rest} 分钟` : `${rest}m`)

  return parts.length === 0 ? (zh ? "不到 1 分钟" : "<1m") : parts.join(" ")
}

export function formatReset(
  resetsAt: number,
  locale: string,
  zh: boolean,
  now: number,
  t: (key: string, vars?: Record<string, string | number | boolean>) => string,
): string {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return ""

  const date = new Date(resetsAt)
  if (Number.isNaN(date.getTime())) return ""
  if (date.getTime() <= now) return t("hud.resetDue")

  const when = new Intl.DateTimeFormat(locale, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)

  return `${t("hud.reset", { date: when })} · ${t("hud.resetIn", { time: formatDuration(date.getTime() - now, zh) })}`
}

export function formatUpdated(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(ts))
}

export function formatClock(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ts))
}

/**
 * DSH scopes its baseline file by the Beijing calendar day. Use the same key
 * so the two apps read and write the same entry.
 */
export function sharedDayKey(timestamp = Date.now()): string {
  return new Date(timestamp + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** Empty, non-numeric, or non-positive goals mean "no goal". */
export function parseGoal(value: string): number | null {
  const text = value.trim()
  if (text === "") return null
  const number = Number(text)
  if (!Number.isFinite(number) || number <= 0) return null
  return Math.round(clamp(number, 0, 100))
}
