// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CHOICES, readChoices, writeChoices } from "./choices.js";

describe("the page's stored choices", () => {
  beforeEach(() => localStorage.clear());

  it("opens with the defaults the first time", () => {
    expect(readChoices("w")).toEqual(DEFAULT_CHOICES);
  });

  it("opens as it was left, per workspace", () => {
    writeChoices("w", { view: "all", hideDone: false, focus: "p" });
    expect(readChoices("w")).toEqual({ view: "all", hideDone: false, focus: "p" });
    expect(readChoices("other")).toEqual(DEFAULT_CHOICES);
  });

  it("falls back to the defaults on a stored value it cannot read", () => {
    localStorage.setItem("kaneo-plugin-goals:choices:w", "{not json");
    expect(readChoices("w")).toEqual(DEFAULT_CHOICES);
    localStorage.setItem("kaneo-plugin-goals:choices:w", JSON.stringify({ view: "sideways" }));
    expect(readChoices("w")).toEqual(DEFAULT_CHOICES);
  });

  it("carries on when storage refuses", () => {
    const refusing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    } as unknown as Storage;
    expect(readChoices("w", refusing)).toEqual(DEFAULT_CHOICES);
    expect(() => writeChoices("w", DEFAULT_CHOICES, refusing)).not.toThrow();
  });

  it("carries on when the browser refuses to hand out storage at all", () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("SecurityError");
      },
    });
    try {
      expect(readChoices("w")).toEqual(DEFAULT_CHOICES);
      expect(() => writeChoices("w", DEFAULT_CHOICES)).not.toThrow();
    } finally {
      if (real) Object.defineProperty(globalThis, "localStorage", real);
    }
  });
});
