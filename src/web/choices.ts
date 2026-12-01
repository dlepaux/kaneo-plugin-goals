// The reader's choices on the Goals page (view, Hide done, board focus), kept
// per workspace in this browser so a reload opens the page as it was left.

import { z } from "zod/mini";
import type { View } from "./board-header.js";

export type Choices = { view: View; hideDone: boolean; focus: string | null };

export const DEFAULT_CHOICES: Choices = { view: "now", hideDone: true, focus: null };

const choicesSchema = z.object({
  view: z.enum(["now", "all"]),
  hideDone: z.boolean(),
  focus: z.nullable(z.string()),
});

const keyOf = (workspaceId: string) => `kaneo-plugin-goals:choices:${workspaceId}`;

// Storage can be missing, full or refused (a private window): the page then
// opens with the defaults and forgets the choices, which costs nothing else.
// Even reading globalThis.localStorage can throw (storage blocked for the
// site), so it is read inside the try.
export function readChoices(workspaceId: string, storage?: Storage): Choices {
  try {
    const raw = (storage ?? globalThis.localStorage)?.getItem(keyOf(workspaceId));
    if (!raw) return DEFAULT_CHOICES;
    const parsed = choicesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_CHOICES;
  } catch {
    return DEFAULT_CHOICES;
  }
}

export function writeChoices(workspaceId: string, choices: Choices, storage?: Storage): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(keyOf(workspaceId), JSON.stringify(choices));
  } catch {
    // See readChoices.
  }
}
