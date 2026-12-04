import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from "solid-js"
import { Portal } from "solid-js/web"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import type { definition } from "./gui"
import { buildTurns, clip, mergeMessages, type RailMessage, type Turn } from "./turns"

/** The rail is a UI convenience, so the outline cache stays small. */
const outlineCache = new Map<string, RailMessage[]>()
const OUTLINE_CACHE_LIMIT = 24



/**
 * Read every user message in a session, oldest first, without loading the
 * whole transcript into the window. The rail can therefore list turns that
 * the virtualized timeline has not mounted yet; selecting one uses the
 * timeline's own `#message-<id>` cursor, which pages history as needed.
 */
async function fetchOutline(session: MountedSession, signal: AbortSignal): Promise<RailMessage[]> {
  const users: RailMessage[] = []
  let cursor: string | undefined

  for (let page = 0; page < 100; page++) {
    const response = await session.server.client.message.list(
      {
        sessionID: session.id,
        type: "user",
        limit: 200,
        ...(cursor === undefined ? { order: "asc" as const } : {}),
        cursor,
      },
      { signal },
    )

    for (const message of response.data) {
      if (message.type === "user") users.push(message)
    }

    const next = response.cursor.next
    if (!next || next === cursor) break
    cursor = next
  }

  return users
}

/**
 * The floating turn rail. It is rendered through the session header slot only
 * to get a per-timeline mount point; the visual rail lives in a body portal.
 */
export function TurnRail(props: { session: MountedSession; active: boolean }) {
  const ctx = usePlugin<typeof definition>()
  let jumpSequence = 0

  const [anchor, setAnchor] = createSignal<HTMLElement>()
  const [scroller, setScroller] = createSignal<HTMLElement>()
  const [railScroller, setRailScroller] = createSignal<HTMLDivElement>()
  const [geometry, setGeometry] = createSignal({ right: 12, top: 0, maxHeight: 420, ready: false })
  const [activeID, setActiveID] = createSignal<string>()
  const [previewID, setPreviewID] = createSignal<string>()
  const [previewPosition, setPreviewPosition] = createSignal<{ top: number; right: number }>()
  const [outline, setOutline] = createSignal<RailMessage[]>([])
  const [loading, setLoading] = createSignal(false)
  const [railOverflow, setRailOverflow] = createSignal(false)

  const visible = () => props.active && ctx.stores.prefs.value.enabled

  const storeMessages = createMemo<RailMessage[]>(() =>
    props.session.server.data.session.message.list(props.session.id),
  )
  const revertMessageID = createMemo(() => props.session.server.data.session.get(props.session.id)?.revert?.messageID)
  const turns = createMemo(() => buildTurns(mergeMessages(outline(), storeMessages()), revertMessageID()))
  const running = createMemo(() => props.session.server.data.session.status(props.session.id) === "running")

  const preview = createMemo(() => {
    const id = previewID()
    const position = previewPosition()
    if (!id || !position) return undefined

    const turn = turns().find((candidate) => candidate.id === id)
    return turn ? { turn, ...position } : undefined
  })

  // Fetch the whole user-message outline once per session. The live synced
  // store is merged on top, so a prompt sent while the rail is open appears
  // immediately even before the next outline read finishes.
  createEffect(
    on([() => props.session.id, () => props.active], ([id, active]) => {
      if (!active || !id) return

      const cached = outlineCache.get(id)
      if (cached) {
        setOutline(cached)
        setLoading(false)
        return
      }

      setOutline([])
      const controller = new AbortController()
      setLoading(true)

      void fetchOutline(props.session, controller.signal)
        .then(
          (messages) => {
            if (controller.signal.aborted) return
            outlineCache.set(id, messages)

            while (outlineCache.size > OUTLINE_CACHE_LIMIT) {
              const oldest = outlineCache.keys().next().value
              if (oldest === undefined) break
              outlineCache.delete(oldest)
            }

            setOutline(messages)
          },
          () => undefined,
        )
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })

      onCleanup(() => controller.abort())
    }),
  )

  const turnLabel = (turn: Turn) => {
    const number = ctx.t("rail.turn", { turn: turn.number })
    return turn.prompt === "" ? number : `${number}: ${clip(turn.prompt, 80)}`
  }

  /**
   * Find the timeline scroller that owns this header slot. The slot and the
   * scroll viewport are siblings inside the same timeline root, so walk up
   * from the hidden anchor until an ancestor contains the viewport.
   */
  function discoverScroller() {
    const marker = anchor()
    if (!marker) return

    let node: HTMLElement | null = marker.parentElement
    while (node && !node.querySelector('[data-slot="session-timeline-scroll"]')) node = node.parentElement

    const root = node?.querySelector<HTMLElement>('[data-slot="session-timeline-scroll"]')
    let found = root?.querySelector<HTMLElement>("[data-scrollable]") ?? root ?? undefined

    // A cached timeline can be detached from the header's ancestor chain.
    // Fall back to the first visible scroll viewport in the document.
    if (!found) {
      found = Array.from(document.querySelectorAll<HTMLElement>('[data-slot="session-timeline-scroll"] [data-scrollable]')).find(
        (candidate) => {
          const rect = candidate.getBoundingClientRect()
          return rect.width > 0 && rect.height > 0
        },
      )
    }

    setScroller(found)
  }

  onMount(() => {
    let attempts = 0
    const find = () => {
      if (scroller()) return
      discoverScroller()
      if (!scroller() && attempts++ < 30) requestAnimationFrame(find)
    }
    find()
  })

  createEffect(() => {
    // Re-discover when a cached timeline becomes active or the route changes.
    props.session.id
    if (!props.active) return
    discoverScroller()
    requestAnimationFrame(discoverScroller)
  })

  // Track the viewport's position and the turn nearest its top edge. The
  // timeline is virtualized, so rows are observed rather than assumed.
  createEffect(() => {
    const element = scroller()
    if (!element || !props.active) return

    let frame: number | undefined

    const update = () => {
      frame = undefined
      const rect = element.getBoundingClientRect()

      if (rect.width === 0 || rect.height === 0) {
        setGeometry((value) => ({ ...value, ready: false }))
        return
      }

      setGeometry({
        right: Math.max(10, window.innerWidth - rect.right + 10),
        top: rect.top + rect.height / 2,
        maxHeight: Math.max(120, Math.min(420, rect.height - 64)),
        ready: true,
      })

      const rows = element.querySelectorAll<HTMLElement>("[data-message-id]")
      let current: string | undefined
      let first: string | undefined

      for (const row of rows) {
        const id = row.dataset.messageId
        if (!id) continue
        if (first === undefined) first = id

        const rowRect = row.getBoundingClientRect()
        if (rowRect.bottom < rect.top + 8) continue
        // Match the timeline's own prompt-in-view line, which is also the
        // base for the app's previous/next commands.
        if (rowRect.top <= rect.top + 100) current = id
        else {
          if (current === undefined) current = id
          break
        }
      }

      setActiveID(current ?? first)
    }

    const schedule = () => {
      if (frame !== undefined) return
      frame = requestAnimationFrame(update)
    }

    element.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)

    const resize = new ResizeObserver(schedule)
    resize.observe(element)

    const mutations = new MutationObserver(schedule)
    mutations.observe(element, { childList: true, subtree: true })

    // Measure once now, so the rail does not wait for a frame that a hidden
    // or occluded window may never run.
    update()

    onCleanup(() => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      element.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      resize.disconnect()
      mutations.disconnect()
    })
  })

  // Fade the rail edges only while its own list is scrollable; a one-turn
  // rail should not sit inside the fade mask.
  createEffect(() => {
    const rail = railScroller()
    // Track the list so a newly added or removed mark re-measures.
    turns().length
    if (!rail) return

    const update = () => setRailOverflow(rail.scrollHeight > rail.clientHeight + 1)
    const resize = new ResizeObserver(update)
    resize.observe(rail)
    const mutations = new MutationObserver(update)
    mutations.observe(rail, { childList: true, subtree: true })
    update()

    onCleanup(() => {
      resize.disconnect()
      mutations.disconnect()
    })
  })

  // Keep the current turn visible inside a long rail, without scrolling the
  // conversation itself.
  createEffect(() => {
    const id = activeID()
    const rail = railScroller()
    // Reading the count makes the effect run again when marks mount.
    turns().length
    if (!id || !rail) return

    const mark = Array.from(rail.querySelectorAll<HTMLElement>("[data-turn-id]")).find(
      (candidate) => candidate.dataset.turnId === id,
    )
    if (!mark) return

    const view = rail.getBoundingClientRect()
    const target = mark.getBoundingClientRect()
    if (target.top < view.top) rail.scrollBy({ top: target.top - view.top - 8, behavior: "smooth" })
    else if (target.bottom > view.bottom) rail.scrollBy({ top: target.bottom - view.bottom + 8, behavior: "smooth" })
  })

  function scrollToLoaded(id: string): boolean {
    const root = scroller()
    if (!root) return false

    const anchorID = `message-${id}`
    const exact = document.getElementById(anchorID)
    const fallback = Array.from(root.querySelectorAll<HTMLElement>("[data-message-id]")).find(
      (row) => row.dataset.messageId === id,
    )
    const target = exact ?? fallback
    if (!target) return false

    const sticky = root.querySelector("[data-session-title]")
    const inset = sticky instanceof HTMLElement ? sticky.offsetHeight : 0
    const top = target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - inset
    root.scrollTo({ top: Math.max(0, top), behavior: "smooth" })
    return true
  }

  /**
   * The app's previous/next commands start from its fresh cursor when one is
   * set, not from the prompt at the top of the view. A tiny scroll clears that
   * freshness (as a real reader scroll does) so the command base matches the
   * turn the rail highlights.
   */
  async function settleCursor() {
    const root = scroller()
    if (!root) return

    const top = root.scrollTop
    root.scrollTop = top + 1
    root.scrollTop = top
    root.dispatchEvent(new Event("scroll", { bubbles: false }))
    await new Promise<void>((resolve) => setTimeout(resolve, 80))
  }

  async function jump(turn: Turn) {
    const sequence = ++jumpSequence
    const loaded = storeMessages().some((message) => message.id === turn.id)

    // The app's previous/next commands can only walk messages in the synced
    // store. Page older history in until the target is loaded, then give the
    // timeline projection a moment to rebuild before stepping.
    if (!loaded) {
      try {
        const data = props.session.server.data.session.message
        let pages = 0
        while (
          !storeMessages().some((message) => message.id === turn.id)
          && data.more(props.session.id)
          && pages++ < 100
        ) {
          await data.loadMore(props.session.id)
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 50))
      } catch {
        return
      }
      if (sequence !== jumpSequence) return
    }

    await settleCursor()
    if (sequence !== jumpSequence) return

    const list = turns()
    const target = list.findIndex((candidate) => candidate.id === turn.id)
    if (target < 0) return

    const active = activeID()
    const current = active ? list.findIndex((candidate) => candidate.id === active) : -1
    const origin = current >= 0 ? current : list.length - 1
    const delta = target - origin

    if (delta === 0) {
      if (scrollToLoaded(turn.id)) return
      return
    }

    // The app's own message commands move the timeline cursor one user turn
    // at a time. They call the cursor's jump directly, so they still reveal
    // turns the virtualizer has not mounted. Repeated calls advance the fresh
    // cursor synchronously; the final jump performs the reveal.
    const command = delta < 0 ? "message.previous" : "message.next"
    for (let step = 0; step < Math.abs(delta); step++) {
      if (sequence !== jumpSequence) return
      if (!ctx.commands.run(command)) break
    }

    setActiveID(turn.id)
  }

  function showPreview(turn: Turn, element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    const assumedHeight = 132
    setPreviewID(turn.id)
    setPreviewPosition({
      top: Math.max(8, Math.min(window.innerHeight - assumedHeight - 8, rect.top + rect.height / 2 - assumedHeight / 2)),
      right: Math.max(8, window.innerWidth - rect.left + 12),
    })
  }

  function hidePreview() {
    setPreviewID(undefined)
    setPreviewPosition(undefined)
  }

  return (
    <>
      <span ref={setAnchor} class="turn-rail-anchor" aria-hidden="true" />
      <Show when={visible() && geometry().ready && turns().length > 0}>
        <Portal>
          <nav
            class="turn-rail"
            aria-label={ctx.t("rail.label")}
            style={{
              right: `${geometry().right}px`,
              top: `${geometry().top}px`,
              "max-height": `${geometry().maxHeight}px`,
            }}
            onPointerLeave={hidePreview}
          >
            <div
              ref={setRailScroller}
              class="turn-rail__scroll"
              classList={{ "turn-rail__scroll--overflow": railOverflow() }}
              onScroll={hidePreview}
            >
              <div class="turn-rail__list">
                <For each={turns()}>
                  {(turn) => {
                    const active = () => activeID() === turn.id
                    const busy = () => running() && turns().at(-1)?.id === turn.id

                    return (
                      <button
                        type="button"
                        class="turn-rail__mark"
                        classList={{
                          "turn-rail__mark--active": active(),
                          "turn-rail__mark--busy": busy(),
                        }}
                        data-turn-id={turn.id}
                        aria-current={active() ? "location" : undefined}
                        aria-label={turnLabel(turn)}
                        title={turnLabel(turn)}
                        onClick={() => void jump(turn)}
                        onPointerEnter={(event) => showPreview(turn, event.currentTarget)}
                        onPointerLeave={hidePreview}
                        onFocus={(event) => showPreview(turn, event.currentTarget)}
                        onBlur={hidePreview}
                      />
                    )
                  }}
                </For>
              </div>
            </div>
            <Show when={loading()}>
              <span class="turn-rail__loading" title={ctx.t("rail.loading")} aria-hidden="true" />
            </Show>
          </nav>

          <Show when={preview()}>
            {(value) => (
              <div
                class="turn-rail__preview"
                role="tooltip"
                style={{ top: `${value().top}px`, right: `${value().right}px` }}
              >
                <div class="turn-rail__preview-title">{ctx.t("rail.turn", { turn: value().turn.number })}</div>
                <div class="turn-rail__preview-prompt">
                  {value().turn.prompt === "" ? ctx.t("rail.emptyPrompt") : value().turn.prompt}
                </div>
                <Show when={value().turn.response !== ""}>
                  <div class="turn-rail__preview-response">{value().turn.response}</div>
                </Show>
              </div>
            )}
          </Show>
        </Portal>
      </Show>
    </>
  )
}
