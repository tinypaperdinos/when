import type { Enricher, EnrichmentResult } from "./enricher";

export class NoneEnricher implements Enricher {
  readonly name = "none";

  async enrich(): Promise<EnrichmentResult> {
    return { people: [], topics: [], dueDate: null };
  }
}
