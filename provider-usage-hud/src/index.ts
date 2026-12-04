import { Plugin } from "@opencode/plugin"

/**
 * The HUD is a window feature. The server half only gives the package a
 * stable plugin id and lets OpenCode load the GUI part normally.
 */
export default Plugin.define({
  id: "provider-usage-hud",
  setup() {},
})
