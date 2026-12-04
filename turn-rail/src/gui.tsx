import { Schema } from "effect"
import { Command, Plugin, Slot, Store, Style } from "@opencode/plugin/gui"
import css from "./turn-rail.css?inline"
import { TurnRail } from "./turn-rail"

const Preferences = Schema.Struct({
  enabled: Schema.Boolean,
})

const definition = Plugin.define({
  stores: {
    prefs: Store.global(Preferences, { enabled: true }),
  },
  i18n: {
    en: {
      "command.group": "Navigation",
      "command.toggle": "Toggle turn rail",
      "command.toggle.description": "Show or hide the turn navigation rail beside the conversation.",
      "rail.label": "Turn navigation",
      "rail.turn": "Turn {{turn}}",
      "rail.emptyPrompt": "(no text)",
      "rail.loading": "Loading all turns…",
    },
    zh: {
      "command.group": "导航",
      "command.toggle": "开关轮次导航条",
      "command.toggle.description": "在对话右侧显示或隐藏按轮次跳转的导航条。",
      "rail.label": "轮次导航",
      "rail.turn": "第 {{turn}} 轮",
      "rail.emptyPrompt": "（无文字）",
      "rail.loading": "正在加载全部轮次…",
    },
  },
  setup(ctx) {
    ctx.add(Style, css)

    ctx.add(Command, (): Command => ({
      id: "toggle",
      title: ctx.t("command.toggle"),
      description: ctx.t("command.toggle.description"),
      group: ctx.t("command.group"),
      run() {
        ctx.stores.prefs.update((prefs) => {
          prefs.enabled = !prefs.enabled
        })
      },
    }))

    ctx.add(Slot, {
      at: "session.header",
      order: 100,
      render: (input) => <TurnRail session={input.session} active={input.active} />,
    })
  },
})

export { definition }
export default definition
