import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  untrack,
} from "solid-js"
import { Portal } from "solid-js/web"
import { usePlugin } from "@opencode/plugin/gui"
import { DshBaselines, type SharedBaseline, type SharedDay, type SharedFile } from "./dsh-baselines"
import type { definition } from "./gui"
import {
  WINDOW_IDS,
  WINDOW_SEGMENTS,
  clamp,
  dayQuotaPosition,
  formatClock,
  formatGoal,
  formatPercent,
  formatReset,
  formatUpdated,
  levelOf,
  parseGoal,
  shareValue,
  sharedDayKey,
  statusOf,
  type FillLevel,
  type GoalMap,
  type StatusLevel,
  type TodayInfo,
  type UsageGo,
  type UsageLimits,
  type UsageMeter,
  type WindowID,
} from "./usage"

type Translate = (key: string, vars?: Record<string, string | number | boolean>) => string

type DragState = {
  pointerId: number
  startX: number
  startY: number
  left: number
  top: number
  width: number
  height: number
  moved: boolean
}

type Position = { left: number; top: number }

const DEFAULT_OFFSET = { right: "20px", bottom: "112px" } as const
const REFRESH_MS = 60_000

function IconRefresh() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M13.5 6.5A5.5 5.5 0 1 0 14 9" />
      <path d="M14 3v4h-4" />
    </svg>
  )
}

function IconSliders() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
      <path d="M2.5 4.5h11" />
      <path d="M2.5 8h11" />
      <path d="M2.5 11.5h11" />
      <circle cx="6" cy="4.5" r="1.4" fill="var(--v2-background-bg-base, #fff)" />
      <circle cx="10.5" cy="8" r="1.4" fill="var(--v2-background-bg-base, #fff)" />
      <circle cx="5" cy="11.5" r="1.4" fill="var(--v2-background-bg-base, #fff)" />
    </svg>
  )
}

function IconMinus() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
      <path d="M3 8h10" />
    </svg>
  )
}

function IconPlus() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
      <path d="M8 3v10" />
      <path d="M3 8h10" />
    </svg>
  )
}

function IconLink() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6.5 3.5h6v6" />
      <path d="M12.5 3.5 5 11" />
      <path d="M8 12.5H3.5v-6" />
    </svg>
  )
}

function storedPosition(left: number | null, top: number | null): Position | undefined {
  return left !== null && top !== null ? { left, top } : undefined
}

function trimError(value: unknown): string {
  const message = value instanceof Error ? value.message : String(value)
  return message.length > 180 ? `${message.slice(0, 179)}…` : message
}

export function UsageHud() {
  const ctx = usePlugin<typeof definition>()
  const prefs = ctx.stores.prefs
  const sharedBaselines = ctx.main(DshBaselines)

  const [limits, setLimits] = createSignal<UsageLimits | null>(null)
  const [today, setToday] = createSignal<Partial<Record<"weekly" | "monthly", TodayInfo>>>({})
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [updatedAt, setUpdatedAt] = createSignal<number | null>(null)
  const [now, setNow] = createSignal(Date.now())
  const [settingsOpen, setSettingsOpen] = createSignal(false)
  const [draft, setDraft] = createSignal<Record<WindowID, string>>({ rolling: "", weekly: "", monthly: "" })

  const [dragCard, setDragCard] = createSignal<Position>()
  const [dragPill, setDragPill] = createSignal<Position>()

  let cardEl: HTMLElement | undefined
  let pillEl: HTMLElement | undefined
  let cardDrag: DragState | undefined
  let pillDrag: DragState | undefined
  let requestID = 0
  let lastLocationKey: string | undefined

  const t: Translate = (key, vars) => ctx.t(key, vars)
  const locale = () => ctx.locale.locale()
  const zh = () => locale().toLowerCase().startsWith("zh")

  const collapsed = () => prefs.value.collapsed
  const goals = (): GoalMap => prefs.value.goals
  const go = () => limits()?.go

  /**
   * Local fallback used when the DSH baseline file cannot be read or written.
   * The provider endpoint has no daily history, so the baseline is the first
   * percentage seen today (or the percentage at a detected reset).
   */
  function annotateToday(go: UsageGo): Partial<Record<"weekly" | "monthly", TodayInfo>> {
    const day = sharedDayKey()
    const at = Date.now()
    const previous = ctx.stores.baselines.value
    const next = { ...previous }
    const result: Partial<Record<"weekly" | "monthly", TodayInfo>> = {}
    let changed = false

    for (const id of ["weekly", "monthly"] as const) {
      const current = Number(go[id].percent)
      if (!Number.isFinite(current) || current < 0) continue

      let baseline = previous[id]
      if (!baseline || baseline.day !== day) {
        baseline = { day, percent: current, at, reset: false }
        next[id] = baseline
        changed = true
      }

      let delta = current - baseline.percent
      if (delta < 0) {
        // The quota reset after today's baseline. Everything now on the bar is
        // post-reset usage, so count it as today's addition.
        delta = current
        baseline = { day, percent: 0, at, reset: true }
        next[id] = baseline
        changed = true
      }

      result[id] = {
        percent: clamp(delta, 0, current),
        baselineAt: baseline.at,
        reset: baseline.reset,
      }
    }

    if (changed) ctx.stores.baselines.set(next)
    return result
  }

  function parseSharedFile(text: string): SharedFile | null {
    if (text.trim() === "") return { version: 1, providers: {} }

    try {
      const value = JSON.parse(text)
      if (value === null || typeof value !== "object" || Array.isArray(value)) return null
      const providers = (value as SharedFile).providers
      if (providers !== undefined && (providers === null || typeof providers !== "object" || Array.isArray(providers))) {
        return null
      }
      return value as SharedFile
    } catch {
      return null
    }
  }

  function baselineAtOf(entry: SharedBaseline | undefined): number | null {
    if (!entry || typeof entry.at !== "string") return null
    const value = Date.parse(entry.at)
    return Number.isFinite(value) ? value : null
  }

  /** Mirror the shared DSH baseline into the local store, so it survives a
   * temporarily unavailable main process or file. */
  function mirrorShared(id: "weekly" | "monthly", day: string, entry: SharedBaseline) {
    const at = baselineAtOf(entry)
    const percent = Number(entry.percent)
    if (at === null || !Number.isFinite(percent)) return
    const reset = entry.reset === true
    const current = ctx.stores.baselines.value[id]
    if (current && current.day === day && current.percent === percent && current.at === at && current.reset === reset) {
      return
    }
    ctx.stores.baselines.update((value) => {
      value[id] = { day, percent, at, reset }
    })
  }

  /**
   * Read and, when needed, update DSH's provider-usage baselines file. DSH
   * stores opencode-go entries by Beijing day and ISO timestamp. The current
   * HUD only merges the weekly/monthly entries; other providers and dates are
   * preserved.
   */
  async function sharedToday(go: UsageGo): Promise<Partial<Record<"weekly" | "monthly", TodayInfo>> | null> {
    let text: string
    try {
      text = await sharedBaselines.read({ signal: ctx.signal })
    } catch {
      return null
    }

    const file = parseSharedFile(text)
    if (!file) return null

    const day = sharedDayKey()
    const now = Date.now()
    const nowIso = new Date(now).toISOString()
    const providers = file.providers ?? {}
    const provider = providers["opencode-go"] ?? {}
    const existingDay = provider[day] ?? {}
    const nextDay: SharedDay = { ...existingDay }
    const result: Partial<Record<"weekly" | "monthly", TodayInfo>> = {}
    let changed = text.trim() === ""

    for (const id of ["weekly", "monthly"] as const) {
      const current = Number(go[id].percent)
      if (!Number.isFinite(current) || current < 0) continue

      const existing = existingDay[id]
      let baselinePercent = Number(existing?.percent)
      let baselineAt = baselineAtOf(existing)
      let reset = existing?.reset === true

      if (!existing || !Number.isFinite(baselinePercent) || baselineAt === null) {
        baselinePercent = current
        baselineAt = now
        reset = false
        nextDay[id] = { percent: current, at: nowIso, reset }
        changed = true
      }

      let delta = current - baselinePercent
      if (delta < 0) {
        delta = current
        baselinePercent = 0
        baselineAt = now
        reset = true
        nextDay[id] = { percent: 0, at: nowIso, reset: true }
        changed = true
      }

      result[id] = { percent: clamp(delta, 0, current), baselineAt: baselineAt!, reset }
      mirrorShared(
        id,
        day,
        nextDay[id] ?? { percent: baselinePercent, at: new Date(baselineAt!).toISOString(), reset },
      )
    }

    if (changed) {
      const next: SharedFile = {
        ...file,
        version: 1,
        providers: {
          ...providers,
          "opencode-go": {
            ...provider,
            [day]: nextDay,
          },
        },
      }

      try {
        await sharedBaselines.write(JSON.stringify(next, null, 2), { signal: ctx.signal })
      } catch {
        // Do not recreate a baseline the shared file cannot persist. The local
        // mirror is the fallback until the file can be written again.
        return null
      }
    }

    return result
  }

  async function resolveToday(go: UsageGo) {
    const shared = await sharedToday(go)
    return shared ?? annotateToday(go)
  }

  async function refresh() {
    const sequence = ++requestID
    setLoading(true)
    setError(null)

    try {
      const session = ctx.sessions.current()
      const location = session?.location ?? (session?.directory ? { directory: session.directory } : undefined)
      const response = await ctx.client.experimental.usage.limits(location ? { location } : undefined)
      if (sequence !== requestID) return

      const data = response.data as UsageLimits | null
      setLimits(data)
      setUpdatedAt(Date.now())
      setNow(Date.now())

      if (data?.go) {
        void resolveToday(data.go)
          .then((value) => {
            if (sequence === requestID) setToday(value)
          })
          .catch(() => undefined)
      } else {
        setToday({})
      }
    } catch (cause) {
      if (sequence !== requestID) return
      setError(trimError(cause))
      setNow(Date.now())
    } finally {
      if (sequence === requestID) setLoading(false)
    }
  }

  // Reload when the routed location changes, and once on mount. The request
  // itself runs untracked so reading ctx.client inside it cannot loop.
  createEffect(() => {
    const session = ctx.sessions.current()
    const directory = session?.location?.directory ?? session?.directory ?? ""
    if (lastLocationKey === directory) return
    lastLocationKey = directory
    untrack(() => void refresh())
  })

  onMount(() => {
    const tick = setInterval(() => {
      if (document.visibilityState === "visible" && !loading()) void refresh()
    }, REFRESH_MS)

    const onVisibility = () => {
      if (document.visibilityState !== "visible") return
      if (Date.now() - (updatedAt() ?? 0) > REFRESH_MS) void refresh()
    }

    document.addEventListener("visibilitychange", onVisibility)
    onCleanup(() => {
      clearInterval(tick)
      document.removeEventListener("visibilitychange", onVisibility)
    })

    const clampStored = () => {
      const value = prefs.value
      const maxLeft = Math.max(8, window.innerWidth - 96)
      const maxTop = Math.max(8, window.innerHeight - 64)

      if (value.left !== null && value.top !== null && (value.left > maxLeft || value.top > maxTop)) {
        const left = value.left
        const top = value.top
        prefs.update((draftValue) => {
          draftValue.left = Math.min(left, maxLeft)
          draftValue.top = Math.min(top, maxTop)
        })
      }

      if (value.pillLeft !== null && value.pillTop !== null && (value.pillLeft > maxLeft || value.pillTop > maxTop)) {
        const left = value.pillLeft
        const top = value.pillTop
        prefs.update((draftValue) => {
          draftValue.pillLeft = Math.min(left, maxLeft)
          draftValue.pillTop = Math.min(top, maxTop)
        })
      }
    }

    window.addEventListener("resize", clampStored)
    onCleanup(() => window.removeEventListener("resize", clampStored))
  })

  const status = createMemo<StatusLevel | "muted">(() => {
    if (error()) return "danger"
    const current = go()
    return current ? statusOf(current, goals()) : "muted"
  })

  const windows = createMemo(() => {
    const current = go()
    if (!current) return []
    return WINDOW_IDS.map((id) => ({ id, meter: current[id] }))
  })

  const headline = createMemo(() => {
    const current = go()
    return current ? `${t("hud.weekly")} ${formatPercent(current.weekly.percent)}` : undefined
  })

  const subtitle = () => {
    if (error() && !limits()) return t("hud.unavailable")
    if (!limits()) return t("hud.loading")
    if (!go()) return t("hud.unavailable")

    const name = limits()?.workspace.name
    return name ? `${name} · ${t("hud.adapter")}` : t("hud.adapter")
  }

  const dotClass = () => `usage-hud__dot usage-hud__dot--${status()}`

  const cardStyle = () => {
    const position = dragCard() ?? storedPosition(prefs.value.left, prefs.value.top)
    return position ? { left: `${position.left}px`, top: `${position.top}px` } : DEFAULT_OFFSET
  }

  const pillStyle = () => {
    const position = dragPill() ?? storedPosition(prefs.value.pillLeft, prefs.value.pillTop)
    return position ? { left: `${position.left}px`, top: `${position.top}px` } : DEFAULT_OFFSET
  }

  function clampPosition(left: number, top: number, width: number): Position {
    return {
      left: clamp(left, 8, Math.max(8, window.innerWidth - width - 8)),
      top: clamp(top, 8, Math.max(8, window.innerHeight - 48)),
    }
  }

  function startCardDrag(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (event.button !== 0) return
    const target = event.target
    if (target instanceof Element && target.closest("button, a, input, select, textarea")) return

    const element = cardEl
    if (!element) return
    const rect = element.getBoundingClientRect()
    cardDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function moveCardDrag(event: PointerEvent & { currentTarget: HTMLElement }) {
    const drag = cardDrag
    if (!drag || drag.pointerId !== event.pointerId) return

    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return

    drag.moved = true
    setDragCard(clampPosition(drag.left + dx, drag.top + dy, drag.width))
  }

  function endCardDrag(event: PointerEvent & { currentTarget: HTMLElement }) {
    const drag = cardDrag
    if (!drag || drag.pointerId !== event.pointerId) return

    cardDrag = undefined
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    if (drag.moved) {
      const position = dragCard()
      if (position) {
        prefs.update((value) => {
          value.left = position.left
          value.top = position.top
        })
      }
    }

    setDragCard(undefined)
  }

  function startPillDrag(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (event.button !== 0) return
    const element = pillEl
    if (!element) return
    const rect = element.getBoundingClientRect()
    pillDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function movePillDrag(event: PointerEvent & { currentTarget: HTMLElement }) {
    const drag = pillDrag
    if (!drag || drag.pointerId !== event.pointerId) return

    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return

    drag.moved = true
    setDragPill(clampPosition(drag.left + dx, drag.top + dy, drag.width))
  }

  function endPillDrag(event: PointerEvent & { currentTarget: HTMLElement }, cancelled: boolean) {
    const drag = pillDrag
    if (!drag || drag.pointerId !== event.pointerId) return

    pillDrag = undefined
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    if (drag.moved) {
      const position = dragPill()
      if (position) {
        prefs.update((value) => {
          value.pillLeft = position.left
          value.pillTop = position.top
        })
      }
      setDragPill(undefined)
      return
    }

    setDragPill(undefined)
    if (!cancelled) toggleCollapsed()
  }

  function toggleCollapsed() {
    const next = !prefs.value.collapsed
    prefs.update((value) => {
      value.collapsed = next
    })
    if (next) setSettingsOpen(false)
  }

  function openGoals() {
    const current = goals()
    setDraft({
      rolling: current.rolling === null ? "" : String(current.rolling),
      weekly: current.weekly === null ? "" : String(current.weekly),
      monthly: current.monthly === null ? "" : String(current.monthly),
    })
    setSettingsOpen(true)
  }

  function saveGoals() {
    const values = draft()
    prefs.update((value) => {
      value.goals.rolling = parseGoal(values.rolling)
      value.goals.weekly = parseGoal(values.weekly)
      value.goals.monthly = parseGoal(values.monthly)
    })
    setSettingsOpen(false)
  }

  function clearGoals() {
    prefs.update((value) => {
      value.goals.rolling = null
      value.goals.weekly = null
      value.goals.monthly = null
    })
    setSettingsOpen(false)
  }

  function updateDraft(id: WindowID, value: string) {
    setDraft((current) => ({ ...current, [id]: value }))
  }

  /**
   * Split one segment into its "before today" and "today" portions. The total
   * fill is the official percentage; the added tail is the local daily delta.
   */
  function segmentPortions(percent: number, added: number, count: number, index: number) {
    const cell = 100 / count
    const start = index * cell
    const end = start + cell
    const total = clamp(percent, 0, 100)
    const today = clamp(added, 0, total)
    const before = total - today

    const normalEnd = Math.min(end, Math.max(start, before))
    const normalWidth = Math.max(0, ((normalEnd - start) / cell) * 100)
    const addedStart = Math.max(start, before)
    const addedEnd = Math.min(end, total)
    const addedLeft = Math.max(0, ((addedStart - start) / cell) * 100)
    const addedWidth = Math.max(0, ((addedEnd - addedStart) / cell) * 100)

    return { normalWidth, addedLeft, addedWidth }
  }

  function toneClass(level: FillLevel) {
    return {
      "usage-hud__tone--warn": level === "warn",
      "usage-hud__tone--error": level === "error",
    }
  }

  function windowRow(item: { id: WindowID; meter: UsageMeter }) {
    const id = item.id
    const meter = item.meter
    const count = WINDOW_SEGMENTS[id]
    const percent = clamp(meter.percent, 0, 100)

    const goal = () => goals()[id]
    const level = () => levelOf(meter, goal())
    const marker = () => {
      const value = goal()
      return value !== null && value > 0 ? clamp(value, 0, 100) : null
    }
    const label = () => `${t(`hud.${id}`)}${count > 0 ? ` · ${t("hud.shares", { count })}` : ""}`
    const share = () => (count > 0 ? shareValue(percent, count) : "")
    const hint = () => (count > 0 ? t("hud.segmentHint", { count }) : undefined)
    const reset = () => formatReset(meter.resetsAt, locale(), zh(), now(), t)
    const goalLabel = () => formatGoal(goal())
    const todayInfo = () => (id === "weekly" || id === "monthly" ? today()[id] : undefined)
    const todayPercent = () => todayInfo()?.percent ?? 0
    const todayTime = () => {
      const info = todayInfo()
      return info ? formatClock(info.baselineAt, locale()) : ""
    }
    const todayTip = () => {
      const info = todayInfo()
      if (!info) return undefined
      return t("hud.todayTip", { time: todayTime(), percent: formatPercent(info.percent) })
    }
    const dayPosition = () => (count > 0 ? dayQuotaPosition(meter.resetsAt, count, now()) : null)
    const dayPercent = () => {
      const position = dayPosition()
      if (!position) return ""
      return Number.isInteger(position.percent) ? String(position.percent) : position.percent.toFixed(1)
    }

    return (
      <div class="usage-hud__window">
        <div class="usage-hud__window-head">
          <span class="usage-hud__label">
            {label()}
            {share() === "" ? null : (
              <span class="usage-hud__share" title={hint()}>
                {share()}
              </span>
            )}
          </span>
          <span class="usage-hud__value">
            <span class="usage-hud__value-main">
              {formatPercent(meter.percent)}
              <Show when={meter.limited}>
                <span class="usage-hud__limited">{t("hud.limited")}</span>
              </Show>
            </span>
            <Show when={todayInfo()}>
              {(info) => (
                <span class="usage-hud__today" title={todayTip()}>
                  <span class="usage-hud__today-dot" />
                  {t("hud.todayAdded", { percent: formatPercent(info().percent) })}
                  <Show when={todayTime() !== ""}>
                    <span class="usage-hud__today-since">· {t("hud.todaySince", { time: todayTime() })}</span>
                  </Show>
                </span>
              )}
            </Show>
          </span>
        </div>

        <Show
          when={count > 0}
          fallback={
            <div class="usage-hud__bar" aria-hidden="true">
              <span
                class="usage-hud__fill"
                classList={toneClass(level())}
                style={{ width: `${percent > 0 ? Math.max(percent, 2) : 0}%` }}
              />
              <Show when={marker() !== null}>
                <span class="usage-hud__goal" style={{ left: `${marker()}%` }} />
              </Show>
            </div>
          }
        >
          <div class="usage-hud__segments" title={hint()} aria-hidden="true">
            <For each={Array.from({ length: count }, (_, index) => index)}>
              {(index) => {
                const parts = () => segmentPortions(percent, todayPercent(), count, index)

                return (
                  <span class="usage-hud__segment">
                    <span
                      class="usage-hud__segment-fill"
                      classList={toneClass(level())}
                      style={{ width: `${parts().normalWidth}%` }}
                    />
                    <Show when={parts().addedWidth > 0}>
                      <span
                        class="usage-hud__segment-added"
                        style={{ left: `${parts().addedLeft}%`, width: `${parts().addedWidth}%` }}
                      />
                    </Show>
                  </span>
                )
              }}
            </For>
            <Show when={marker() !== null}>
              <span class="usage-hud__goal" style={{ left: `${marker()}%` }} />
            </Show>
            <Show when={dayPosition()}>
              <span
                class="usage-hud__day"
                style={{ left: `${dayPosition()!.percent}%` }}
                title={t("hud.todayHint")}
              >
                <span class="usage-hud__day-dot" />
              </span>
            </Show>
          </div>
        </Show>

        <Show when={dayPosition()}>
          {(position) => (
            <div class="usage-hud__timeline">
              <span>{t("hud.todayDay", { day: position().day, days: position().days })}</span>
              <span>{t("hud.quotaPosition", { percent: dayPercent() })}</span>
            </div>
          )}
        </Show>

        <div class="usage-hud__meta">
          <span class="usage-hud__goal-text">
            <Show
              when={goalLabel() !== null}
              fallback={
                <button type="button" class="usage-hud__goal-link" onClick={openGoals}>
                  {t("hud.setGoal")}
                </button>
              }
            >
              {t("hud.goal", { value: goalLabel()! })}
            </Show>
          </span>
          <span class="usage-hud__reset" title={reset()}>
            {reset()}
          </span>
        </div>
      </div>
    )
  }

  function header() {
    return (
      <div
        class="usage-hud__header"
        onPointerDown={startCardDrag}
        onPointerMove={moveCardDrag}
        onPointerUp={endCardDrag}
        onPointerCancel={endCardDrag}
      >
        <span class={dotClass()} />
        <div class="usage-hud__head">
          <div class="usage-hud__name">{t("hud.title")}</div>
          <div class="usage-hud__sub">{subtitle()}</div>
        </div>
        <Show when={loading()}>
          <span class="usage-hud__spinner" aria-hidden="true" />
        </Show>
        <Show when={go()}>
          <button
            type="button"
            class="usage-hud__icon-btn"
            title={t("hud.settings")}
            aria-label={t("hud.settings")}
            onClick={settingsOpen() ? () => setSettingsOpen(false) : openGoals}
          >
            <IconSliders />
          </button>
        </Show>
        <button
          type="button"
          class="usage-hud__icon-btn"
          title={t("hud.refresh")}
          aria-label={t("hud.refresh")}
          onClick={() => void refresh()}
        >
          <IconRefresh />
        </button>
        <button
          type="button"
          class="usage-hud__icon-btn"
          title={t("hud.collapse")}
          aria-label={t("hud.collapse")}
          onClick={toggleCollapsed}
        >
          <IconMinus />
        </button>
      </div>
    )
  }

  function body() {
    return (
      <div class="usage-hud__body">
        <Show when={error() && limits()}>
          <div class="usage-hud__error-line">
            <span>{t("hud.error")}</span>
            <button type="button" class="usage-hud__goal-link" onClick={() => void refresh()}>
              {t("hud.retry")}
            </button>
          </div>
        </Show>

        <Show when={!limits() && !error()}>
          <div class="usage-hud__window">
            <div class="usage-hud__skeleton" style={{ width: "64%" }} />
            <div class="usage-hud__skeleton" style={{ width: "100%", "margin-top": "8px" }} />
            <div class="usage-hud__skeleton" style={{ width: "84%", "margin-top": "8px" }} />
          </div>
        </Show>

        <Show when={!limits() && error()}>
          <div class="usage-hud__empty usage-hud__empty--error">
            <div class="usage-hud__empty-title">{t("hud.error")}</div>
            <div>{error()}</div>
            <div class="usage-hud__actions">
              <button type="button" class="usage-hud__btn" onClick={() => void refresh()}>
                {t("hud.retry")}
              </button>
            </div>
          </div>
        </Show>

        <Show when={limits() && !go()}>
          <div class="usage-hud__empty">
            <div class="usage-hud__empty-title">{t("hud.unavailable")}</div>
            <div>{t("hud.noGo")}</div>
            <div class="usage-hud__actions">
              <button type="button" class="usage-hud__btn" onClick={() => void refresh()}>
                {t("hud.retry")}
              </button>
            </div>
          </div>
        </Show>

        <Show when={go()}>
          <For each={windows()}>{(item) => windowRow(item)}</For>
        </Show>

        <Show when={settingsOpen() && go()}>
          <div class="usage-hud__settings">
            <div class="usage-hud__settings-title">{t("hud.goalsTitle")}</div>
            <For each={WINDOW_IDS}>
              {(id) => (
                <label class="usage-hud__settings-row">
                  <span>{t(`hud.${id}`)}</span>
                  <input
                    class="usage-hud__input"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    placeholder="80"
                    value={draft()[id]}
                    onInput={(event) => updateDraft(id, event.currentTarget.value)}
                  />
                  <span class="usage-hud__settings-unit">%</span>
                </label>
              )}
            </For>
            <div class="usage-hud__hint">{t("hud.goalsHint")}</div>
            <div class="usage-hud__actions">
              <button type="button" class="usage-hud__btn" onClick={clearGoals}>
                {t("hud.clear")}
              </button>
              <span class="usage-hud__actions-spacer" />
              <button type="button" class="usage-hud__btn" onClick={() => setSettingsOpen(false)}>
                {t("hud.cancel")}
              </button>
              <button type="button" class="usage-hud__btn usage-hud__btn--primary" onClick={saveGoals}>
                {t("hud.save")}
              </button>
            </div>
          </div>
        </Show>

        <div class="usage-hud__footer">
          <span>
            {updatedAt() === null
              ? t("hud.loading")
              : t("hud.updated", { time: formatUpdated(updatedAt()!, locale()) })}
          </span>
          <Show
            when={limits()?.workspace.usageURL}
            fallback={<span>{t("hud.official")}</span>}
          >
            {(url) => (
              <button
                type="button"
                class="usage-hud__footer-link"
                title={`${t("hud.details")}: ${url()}`}
                onClick={() => ctx.system.openExternal(url())}
              >
                {t("hud.details")}
                <IconLink />
              </button>
            )}
          </Show>
        </div>
      </div>
    )
  }

  function cardView() {
    return (
      <div class="usage-hud" style={cardStyle()}>
        <section
          ref={(element) => {
            cardEl = element
          }}
          class="usage-hud__card"
          aria-label={t("hud.title")}
        >
          {header()}
          {body()}
        </section>
      </div>
    )
  }

  function pillView() {
    return (
      <div class="usage-hud" style={pillStyle()}>
        <div
          ref={(element) => {
            pillEl = element
          }}
          class="usage-hud__pill"
          role="button"
          tabIndex={0}
          aria-expanded="false"
          aria-label={t("hud.expand")}
          title={t("hud.expand")}
          onPointerDown={startPillDrag}
          onPointerMove={movePillDrag}
          onPointerUp={(event) => endPillDrag(event, false)}
          onPointerCancel={(event) => endPillDrag(event, true)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              toggleCollapsed()
            }
          }}
        >
          <span class={dotClass()} />
          <span class="usage-hud__pill-text">{t("hud.collapsed")}</span>
          <Show when={headline()}>
            {(value) => <span class="usage-hud__pill-sub">{value()}</span>}
          </Show>
          <span class="usage-hud__pill-plus" aria-hidden="true">
            <IconPlus />
          </span>
        </div>
      </div>
    )
  }

  return <Portal>{collapsed() ? pillView() : cardView()}</Portal>
}
