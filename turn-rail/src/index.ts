import { Plugin } from "@opencode/plugin"

/**
 * The server half is intentionally empty: the feature lives in the desktop
 * window. Declaring an id here gives the GUI part a stable plugin id and
 * makes the package part of OpenCode's normal plugin list.
 */
export default Plugin.define({
  id: "turn-rail",
  setup() {},
})
