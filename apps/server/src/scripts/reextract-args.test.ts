import { describe, expect, it } from "vitest";
import { parseReextractArgs } from "./reextract-args";

describe("parseReextractArgs", () => {
  it("uses the server time zone when --time-zone is absent", () => {
    expect(parseReextractArgs([])).toEqual({ timeZone: "UTC" });
  });

  it("accepts a known time zone", () => {
    expect(parseReextractArgs(["--time-zone", "Europe/Berlin"])).toEqual({
      timeZone: "Europe/Berlin",
    });
  });

  it("accepts a known time zone in any case", () => {
    expect(parseReextractArgs(["--time-zone=europe/berlin"])).toEqual({
      timeZone: "europe/berlin",
    });
  });

  it.each(["Europe/Berln", "Mars/Base", ""])("rejects unknown time zone %j", (zone) => {
    expect(() => parseReextractArgs(["--time-zone", zone])).toThrow(`Unknown time zone "${zone}"`);
  });

  it("rejects unknown options", () => {
    expect(() => parseReextractArgs(["--timezone", "Europe/Berlin"])).toThrow();
  });
});
