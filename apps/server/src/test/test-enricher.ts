import type { Enricher, EnrichmentInput, EnrichmentResult } from "../enrichment/enricher";

// `respond` may return malformed results or throw synchronously, to exercise validation
// and error handling.
export class TestEnricher implements Enricher {
  readonly name = "test";
  readonly calls: EnrichmentInput[] = [];

  constructor(private readonly respond: (input: EnrichmentInput) => Promise<unknown>) {}

  enrich(input: EnrichmentInput): Promise<EnrichmentResult> {
    this.calls.push(input);
    return this.respond(input) as Promise<EnrichmentResult>;
  }
}

export function enricherReturning(result: Partial<EnrichmentResult>) {
  return new TestEnricher(async () => ({ people: [], topics: [], dueDate: null, ...result }));
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
