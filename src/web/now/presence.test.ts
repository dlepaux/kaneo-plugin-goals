import { describe, expect, it } from "vitest";
import { type Entry, mergePresence, removeEntry } from "./presence.js";

const id = (s: string) => s;
const keys = (entries: readonly Entry<string>[]) => entries.map((e) => (e.leaving ? `-${e.key}` : e.key));

describe("mergePresence", () => {
  it("shows the items in their order when nothing left", () => {
    expect(keys(mergePresence([], ["a", "b"], id))).toEqual(["a", "b"]);
  });

  it("keeps an item that left where it was, marked leaving", () => {
    const before = mergePresence([], ["a", "b", "c"], id);
    expect(keys(mergePresence(before, ["a", "c"], id))).toEqual(["a", "-b", "c"]);
  });

  it("keeps a first item that left at the top", () => {
    const before = mergePresence([], ["a", "b"], id);
    expect(keys(mergePresence(before, ["b"], id))).toEqual(["-a", "b"]);
  });

  it("keeps two neighbours that left together in their order", () => {
    const before = mergePresence([], ["a", "b", "c", "d"], id);
    expect(keys(mergePresence(before, ["a", "d"], id))).toEqual(["a", "-b", "-c", "d"]);
  });

  it("changes nothing when run again on its own output with the same items", () => {
    const once = mergePresence(mergePresence([], ["a", "b", "c"], id), ["a", "c"], id);
    expect(keys(mergePresence(once, ["a", "c"], id))).toEqual(keys(once));
  });

  it("takes an item back that returns before its exit ended", () => {
    const gone = mergePresence(mergePresence([], ["a", "b"], id), ["a"], id);
    expect(keys(mergePresence(gone, ["a", "b"], id))).toEqual(["a", "b"]);
  });
});

describe("removeEntry", () => {
  it("drops a leaving entry once its exit ends, never a present one", () => {
    const entries = mergePresence(mergePresence([], ["a", "b"], id), ["a"], id);
    expect(keys(removeEntry(entries, "b"))).toEqual(["a"]);
    expect(keys(removeEntry(entries, "a"))).toEqual(["a", "-b"]);
  });
});
