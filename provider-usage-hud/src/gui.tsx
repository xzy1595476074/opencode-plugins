import { Schema } from "effect"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { Plugin, Slot, Store, Style } from "@opencode/plugin/gui"
import { DshBaselines } from "./dsh-baselines"
import css from "./usage-hud.css?inline"
import { UsageHud } from "./usage-hud"

function dshBaselinesFile() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.length > 0
    ? process.env.DSH_HOME
    : join(homedir(), ".dsh")
  return join(home, "provider-usage", "baselines.json")
}

const Preferences = Schema.Struct({
  collapsed: Schema.Boolean,
  left: Schema.NullOr(Schema.Number),
  top: Schema.NullOr(Schema.Number),
  pillLeft: Schema.NullOr(Schema.Number),
  pillTop: Schema.NullOr(Schema.Number),
  goals: Schema.Struct({
    rolling: Schema.NullOr(Schema.Number),
    weekly: Schema.NullOr(Schema.Number),
    monthly: Schema.NullOr(Schema.Number),
  }),
})

const Baseline = Schema.Struct({
  day: Schema.String,
  percent: Schema.Number,
  at: Schema.Number,
  reset: Schema.Boolean,
})

const Baselines = Schema.Struct({
  weekly: Schema.NullOr(Baseline),
  monthly: Schema.NullOr(Baseline),
})

const definition = Plugin.define({
  stores: {
    prefs: Store.global(Preferences, {
      collapsed: false,
      left: null,
      top: null,
      pillLeft: null,
      pillTop: null,
      goals: { rolling: null, weekly: null, monthly: null },
    }),
    baselines: Store.global(Baselines, {
      weekly: null,
      monthly: null,
    }),
  },
  i18n: {
    en: {
      "hud.title": "OpenCode Go",
      "hud.adapter": "Official usage API",
      "hud.rolling": "Rolling window",
      "hud.weekly": "This week",
      "hud.monthly": "This month",
      "hud.shares": "{{count}} shares",
      "hud.segmentHint": "The {{count}}-part split is proportional: filled shares = official percentage × {{count}}.",
      "hud.goal": "Goal {{value}}",
      "hud.setGoal": "Set goal",
      "hud.goalsTitle": "Goals",
      "hud.goalsHint": "Goals stay on this machine and are never sent to the provider.",
      "hud.clear": "Clear goals",
      "hud.cancel": "Cancel",
      "hud.save": "Save",
      "hud.refresh": "Refresh",
      "hud.collapse": "Collapse",
      "hud.expand": "Expand",
      "hud.settings": "Set goals",
      "hud.loading": "Reading usage…",
      "hud.updated": "Updated {{time}}",
      "hud.error": "Could not read usage",
      "hud.retry": "Retry",
      "hud.unavailable": "Official usage unavailable",
      "hud.noGo": "This workspace has no OpenCode Go usage.",
      "hud.reset": "Resets {{date}}",
      "hud.resetIn": "in {{time}}",
      "hud.resetDue": "Reset due",
      "hud.todayAdded": "Today +{{percent}}",
      "hud.todaySince": "since {{time}}",
      "hud.todayTip": "Today's addition is counted from {{time}}: +{{percent}}. Green is today; the rest is earlier usage.",
      "hud.todayDay": "Day {{day}}/{{days}}",
      "hud.quotaPosition": "today's quota ends at {{percent}}%",
      "hud.todayHint": "The dashed line marks the end of today's quota share in the period, not the actual elapsed time.",
      "hud.limited": "Limited",
      "hud.collapsed": "Usage",
      "hud.details": "Usage details",
      "hud.official": "Official data",
    },
    zh: {
      "hud.title": "OpenCode Go",
      "hud.adapter": "官方用量接口",
      "hud.rolling": "滚动窗口",
      "hud.weekly": "本周",
      "hud.monthly": "本月",
      "hud.shares": "{{count}} 份",
      "hud.segmentHint": "{{count}} 份等分，填充份额 = 官方百分比 × {{count}}。",
      "hud.goal": "目标 {{value}}",
      "hud.setGoal": "设置目标",
      "hud.goalsTitle": "目标",
      "hud.goalsHint": "目标只保存在本机，不会发送给 provider。",
      "hud.clear": "清除目标",
      "hud.cancel": "取消",
      "hud.save": "保存",
      "hud.refresh": "刷新",
      "hud.collapse": "收起",
      "hud.expand": "展开",
      "hud.settings": "设置目标",
      "hud.loading": "正在读取用量…",
      "hud.updated": "{{time}} 更新",
      "hud.error": "读取用量失败",
      "hud.retry": "重试",
      "hud.unavailable": "官方用量不可用",
      "hud.noGo": "当前工作区没有 OpenCode Go 用量。",
      "hud.reset": "{{date}} 重置",
      "hud.resetIn": "{{time}}后",
      "hud.resetDue": "即将重置",
      "hud.todayAdded": "今日 +{{percent}}",
      "hud.todaySince": "{{time}} 起",
      "hud.todayTip": "今日增量从 {{time}} 起计算：+{{percent}}。绿色是今天新增的部分，其余是更早的用量。",
      "hud.todayDay": "今天第 {{day}}/{{days}} 天",
      "hud.quotaPosition": "今日额度位置 {{percent}}%",
      "hud.todayHint": "虚线标在今天这份额度的末尾，不是实际时间进度。",
      "hud.limited": "已受限",
      "hud.collapsed": "用量",
      "hud.details": "用量详情",
      "hud.official": "官方数据",
    },
  },
  setup(ctx) {
    ctx.add(Style, css)
    ctx.add(Slot, {
      at: "window.bottom",
      render: () => <UsageHud />,
    })
  },
  main(ctx) {
    let writeSequence = 0
    let writeChain = Promise.resolve()

    const writeText = async (text: string) => {
      JSON.parse(text)
      const file = dshBaselinesFile()
      await mkdir(dirname(file), { recursive: true })
      const temp = `${file}.opencode-${process.pid}-${++writeSequence}.tmp`

      try {
        await writeFile(temp, text.endsWith("\n") ? text : `${text}\n`, "utf8")
        await rename(temp, file)
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined)
        throw error
      }
    }

    ctx.provide(DshBaselines, {
      async read() {
        try {
          return await readFile(dshBaselinesFile(), "utf8")
        } catch (error) {
          if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") {
            return ""
          }
          throw error
        }
      },

      write(text) {
        const run = writeChain.then(() => writeText(text), () => writeText(text))
        writeChain = run.then(() => undefined, () => undefined)
        return run
      },
    })

  },
})

export { definition }
export default definition
