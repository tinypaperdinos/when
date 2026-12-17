import { describe, expect, it } from "vitest";
import { createEnricher } from "./enricher-config";
import { NoneEnricher } from "./none-enricher";

describe("createEnricher", () => {
  it.each([undefined, "", "  ", "none", " none "])("maps %j to the none provider", (name) => {
    const enricher = createEnricher(name);

    expect(enricher).toBeInstanceOf(NoneEnricher);
    expect(enricher.name).toBe("none");
  });

  it.each(["openai", "None", "toString", "__proto__"])("rejects unknown %j", (name) => {
    expect(() => createEnricher(name)).toThrow(
      `Unknown WHEN_ENRICHER "${name}"; expected one of: none`,
    );
  });
});

describe("NoneEnricher", () => {
  it("returns an empty result", async () => {
    await expect(new NoneEnricher().enrich()).resolves.toEqual({
      people: [],
      topics: [],
      dueDate: null,
    });
  });
});
