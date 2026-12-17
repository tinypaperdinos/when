import { afterEach, describe, expect, it, vi } from "vitest";
import { browserTimeZone } from "./time-zone";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("browserTimeZone", () => {
  it("returns the zone Intl reports", () => {
    expect(browserTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("returns undefined when Intl reports an empty zone", () => {
    const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...resolvedOptions.call(this), timeZone: "" };
    });

    expect(browserTimeZone()).toBeUndefined();
  });
});
