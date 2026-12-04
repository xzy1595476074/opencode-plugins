import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

/**
 * The DSH provider-usage plugin and this HUD can share one local baseline
 * file. The window asks the Electron main process to read or write the file;
 * the text is JSON so the window can merge only its own provider entry.
 */
export const DshBaselines = Ipc.define({
  id: "provider-usage-hud.dsh-baselines",
  methods: {
    read: { output: Schema.String },
    write: { input: Schema.String },
  },
})

export type SharedBaseline = {
  percent: number
  at: string
  reset?: boolean
}

export type SharedDay = Record<string, SharedBaseline>

export type SharedProvider = Record<string, SharedDay>

export type SharedFile = {
  version?: number
  providers?: Record<string, SharedProvider>
}
