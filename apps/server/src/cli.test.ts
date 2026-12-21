import { describe, expect, it } from "vitest";
import { defaultDataDir } from "./cli";

describe("defaultDataDir", () => {
  it("uses Application Support on macOS", () => {
    expect(defaultDataDir("darwin", {}, "/Users/me")).toBe("/Users/me/Library/Application Support/when");
  });

  it("uses XDG_DATA_HOME on Linux when set", () => {
    expect(defaultDataDir("linux", { XDG_DATA_HOME: "/data" }, "/home/me")).toBe("/data/when");
  });

  it("falls back to ~/.local/share on Linux", () => {
    expect(defaultDataDir("linux", {}, "/home/me")).toBe("/home/me/.local/share/when");
  });
});
