// The workspace settings Goals declares. Kaneo draws them on the plugin's
// settings in the workspace, where only members allowed to manage the
// workspace's settings can change them, and hands their values to the page.
import type { SettingsSchema } from "@kaneo/plugin-sdk";

export const settings = {
  // Off by default: the strip reads another plugin's route, and a workspace
  // turns it on only where such a plugin runs (now/crew.ts).
  showAgents: {
    type: "boolean",
    label: "Show agents at work",
    description:
      "On the Now view, list the agents working on this workspace's cards and mark the cards they hold. Needs a plugin that reports agent presence; without one, nothing shows.",
    default: false,
  },
} as const satisfies SettingsSchema;

// Kaneo validates the values against the schema; anything else reads as off.
export function showsAgents(values: Readonly<Record<string, unknown>>): boolean {
  return values.showAgents === true;
}
