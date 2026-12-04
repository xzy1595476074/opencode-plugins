# Provider usage HUD · OpenCode

A floating card in the bottom-right corner of OpenCode Desktop that shows how
much of the **OpenCode Go** subscription quota is used. It follows OpenCode's
own usage data rather than estimating from local tokens.

This is the OpenCode counterpart of the DeepSeek Harness plugin
[`provider-usage-widget`](https://github.com/xzy1595476074/dsh-plugins/tree/main/provider-usage-widget).
Only the OpenCode subscription is implemented here; the provider picker from
the DSH version is intentionally omitted.

## What it shows

- **Rolling window** — the provider's rolling percentage and reset time.
- **This week** — the weekly percentage, drawn as **7 shares**.
- **This month** — the monthly percentage, drawn as **30 shares**.
- Exact percentages stay beside the bars. The cells are proportional shares of
  the provider's quota, not a per-day history; the API returns a cumulative
  percentage and a reset time.
- **Today's addition** — the weekly and monthly bars end in a green tail for
  the amount added today, with a `Today +x% · since HH:MM` badge. The provider
  endpoint has no daily history, so this is a local observation delta (see
  below).
- **Today's position** — a dashed marker with a dot sits at the end of today's
  share of the quota period, derived from the reset time and the 7/30 split
  (day 3/7 → 42.9%, day 12/30 → 40%). A caption below the bar shows
  `Day 3/7 · today's quota ends at 42.9%`. This is the calendar position of
  today, not today's usage; the green tail is the usage.
- A **limited** badge when the provider reports that the window is exhausted.
- The workspace name and a link to the OpenCode Console usage page.
- The last update time. The card refreshes once a minute while the page is
  visible; the refresh button reads it immediately.

## Use it

The card appears in the bottom-right corner, above the composer.

- Drag the header to move the card.
- Drag the collapsed pill to move it; click (without dragging) or press Enter
  to expand.
- The minus button collapses the card into a small pill.
- The refresh button reads the usage endpoint again.
- The sliders button opens local goals.

## Today's addition and the shared DSH baseline

The usage endpoint returns only a cumulative percentage and a reset time, not a
per-day breakdown. To show today's increment, this HUD reads and writes the
**same baseline file as the DSH provider-usage plugin**:

```text
$DSH_HOME/provider-usage/baselines.json
# normally
~/.dsh/provider-usage/baselines.json
```

The relevant entry is:

```json
{
  "version": 1,
  "providers": {
    "opencode-go": {
      "2026-12-03": {
        "weekly": { "percent": 30, "at": "2026-12-02T23:56:51.783Z" },
        "monthly": { "percent": 20, "at": "2026-12-02T22:56:51.783Z" }
      }
    }
  }
}
```

- If DSH has already saved a baseline for today, this HUD uses it directly.
- If there is no entry for today, this HUD creates one from the current
  percentage and writes it back, so DSH can use the same baseline.
- `today = current - baseline`, rendered as the green tail and the
  `Today +x%` badge.
- If the percentage drops (the weekly or monthly quota reset), the baseline is
  reset to zero and the current percentage counts as today's post-reset use.
- Writes are atomic and preserve other providers and dates. An unreadable or
  invalid file falls back to the local mirror and is not overwritten.
- A local mirror in `plugin.provider-usage-hud.baselines` keeps the feature
  working if the Electron main bridge or the file is temporarily unavailable.

DSH loads its baseline once when it starts. If this HUD creates a new baseline
while DSH is already running, DSH will pick it up on its next start/refresh of
the plugin; the HUD, in contrast, reads the shared file on every refresh, so it
follows DSH's updates immediately.

The day key is **Beijing time**, matching DSH's file format. The `since` time in
the badge is displayed in the user's local time. If the app was not running
earlier in the day, the plugin cannot reconstruct usage from before the first
observation (or the last reset); the badge shows that starting time.

## Goals

Each percentage window can have a local goal (for example 80%). Until a goal
is set the row says **Set goal** and draws no marker. Once set:

- A thin vertical line marks the goal on the bar.
- The row and the header dot turn to the warning colour when usage reaches the
  goal.
- Usage at 100% (or a provider `limited` flag) turns the row to the error
  colour.

Goals are stored in the plugin's local OpenCode storage
(`plugin.provider-usage-hud.prefs`) and are never sent to the provider. Clear
them from the goals panel at any time.

## Where the data comes from

The window half calls OpenCode's own server endpoint:

```text
GET /api/experimental/usage/limits
```

through `ctx.client.experimental.usage.limits(...)`. The response contains the
workspace, the OpenCode Go `rolling` / `weekly` / `monthly` meters
(`percent`, `limited`, `resetsAt`), and any budgets. The desktop app's server
already has the signed-in OpenCode Console session, so this plugin never reads,
stores, or forwards a provider API key.

The only network call is the usage read. No prompt text, session content, or
file data is sent. If the endpoint is unavailable (for example, the workspace
is not signed in), the card explains the failure and keeps the rest of
OpenCode unchanged; it does not fall back to local token estimates.

## Install

Install the package from the GitHub repository into the global OpenCode
config:

```powershell
opencode plugin add 'github:xzy1595476074/opencode-plugins#main::path:provider-usage-hud'
```

`#main` follows the branch and checks for updates on startup and every 24
hours. Use `#v0.1.0` (or a full commit hash) for a pinned version. The Desktop
GUI part loads from the global config only; do not put it in a project-level
config.

For local development, point the global `plugins` array at this directory
instead:

```jsonc
// ~/.config/opencode/opencode.json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "<path-to-checkout>/provider-usage-hud"
  ]
}
```

For a local checkout, keep `node_modules` (the server half resolves
`@opencode/plugin`) and the built `dist/gui-experimental.cjs`. OpenCode
watches the config and plugin files; if the window does not pick up a change
immediately, run `/reload` or reopen the window.

## Develop

```bash
npm install
npm run typecheck
npm run compile     # writes dist/gui-experimental.cjs
npm run watch       # rebuild while editing; the desktop app reloads the GUI
```

## Limitations

- This is a **Desktop GUI plugin** using OpenCode's experimental GUI API.
  OpenCode upgrades may require small API or DOM adjustments.
- It shows the **OpenCode Go** workspace usage only. Other API providers and
  per-model budgets are not displayed.
- The provider reports percentages, not dollar amounts, so the card shows
  percentages and reset times.
- Today's addition is a local baseline delta shared with DSH, not a
  provider-provided daily statistic. It starts from the first observation of
  the day (or the last reset), not necessarily from midnight.
- DSH reads its baseline file at startup. A baseline first created by this HUD
  while DSH is already running may need a DSH restart before DSH uses it.
- The UI endpoint is experimental (`/api/experimental/usage/limits`). When it
  is unavailable, the card shows an error instead of guessing.
- Goals are presentation-only local thresholds; they do not enforce anything
  on the provider.

## Structure

```
src/index.ts       server half: declares the plugin id
src/gui.tsx        GUI entry: global store, i18n, window.bottom slot
src/usage-hud.tsx  floating card, pill, drag, goals, refresh loop
src/usage.ts       usage types, percentage/segment helpers, reset formatting
src/usage-hud.css  card, bars, goals panel, and pill styles
```
