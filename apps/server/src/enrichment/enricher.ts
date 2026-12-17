export interface EnrichmentInput {
  text: string;
  // Reference instant for relative dates, as in the rule stage.
  createdAt: Date;
  timeZone: string;
}

export interface EnrichmentResult {
  people: string[];
  topics: string[];
  dueDate: { date: Date; hasTime: boolean } | null;
}

// Errors thrown by a provider are logged as is, so their messages must not contain the
// note text or result values.
export interface Enricher {
  readonly name: string;
  enrich(input: EnrichmentInput): Promise<EnrichmentResult>;
}

export interface EnrichmentScheduler {
  schedule(noteId: string, timeZone?: string): void;
}

export const noEnrichment: EnrichmentScheduler = { schedule() {} };
