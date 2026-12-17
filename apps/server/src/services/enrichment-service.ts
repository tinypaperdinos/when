import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Enricher, EnrichmentResult, EnrichmentScheduler } from "../enrichment/enricher";
import { noEnrichment } from "../enrichment/enricher";
import { NoneEnricher } from "../enrichment/none-enricher";
import { normalizeMarkerKey } from "../extraction/rule-extractor";
import { resolveTimeZone } from "../extraction/time-zone";
import { linkPerson, linkTopic, pruneOrphans } from "./derived-links";

export type EnrichOutcome = "applied" | "missing" | "stale" | "invalid";

const enrichmentResultSchema = z.object({
  people: z.array(z.string()),
  topics: z.array(z.string()),
  dueDate: z.object({ date: z.date(), hasTime: z.boolean() }).nullable(),
});

function normalizeNames(names: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const key = normalizeMarkerKey(name);
    if (name && !seen.has(key)) {
      seen.add(key);
      result.push(name);
    }
  }
  return result;
}

export class EnrichmentService implements EnrichmentScheduler {
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly db: PrismaClient,
    private readonly enricher: Enricher,
    private readonly logError: (message: string, error: unknown) => void = console.error,
  ) {}

  schedule(noteId: string, timeZone?: string): void {
    // enrich() is async, so even a synchronous throw from the enricher arrives as a rejection.
    const job = this.enrich(noteId, timeZone)
      .then(
        () => undefined,
        (error: unknown) => this.logError(`Enrichment failed for note ${noteId}`, error),
      )
      // A throwing logger must not escape as an unhandled rejection and crash the server.
      .catch(() => undefined)
      .finally(() => this.inFlight.delete(job));
    this.inFlight.add(job);
  }

  async whenIdle(): Promise<void> {
    while (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }
  }

  async enrich(noteId: string, timeZone?: string): Promise<EnrichOutcome> {
    const note = await this.db.note.findUnique({ where: { id: noteId } });
    if (!note) return "missing";

    // Outside any transaction: a slow provider must not hold one open.
    const raw = await this.enricher.enrich({
      text: note.text,
      createdAt: note.createdAt,
      timeZone: resolveTimeZone(timeZone),
    });

    const parsed = enrichmentResultSchema.safeParse(raw);
    if (!parsed.success) {
      this.logError(
        `Enrichment result invalid for note ${noteId}`,
        parsed.error.issues.map((issue) => ({ path: issue.path, code: issue.code })),
      );
      return "invalid";
    }

    return this.apply(noteId, note.text, parsed.data);
  }

  private apply(noteId: string, text: string, result: EnrichmentResult) {
    return this.db.$transaction(async (tx): Promise<EnrichOutcome> => {
      const note = await tx.note.findUnique({ where: { id: noteId } });
      if (!note) return "missing";
      // An edit while the enricher ran has scheduled its own enrichment. Compared by text,
      // not updatedAt, because completing a note bumps updatedAt too.
      if (note.text !== text) return "stale";

      await tx.notePerson.deleteMany({ where: { noteId, source: "enrichment" } });
      await tx.noteTopic.deleteMany({ where: { noteId, source: "enrichment" } });
      for (const name of normalizeNames(result.people)) {
        await linkPerson(tx, noteId, name, "enrichment");
      }
      for (const name of normalizeNames(result.topics)) {
        await linkTopic(tx, noteId, name, "enrichment");
      }

      if (note.dueDateSource !== "rule") {
        await tx.note.update({
          where: { id: noteId },
          data: {
            dueDate: result.dueDate?.date ?? null,
            dueDateHasTime: result.dueDate?.hasTime ?? false,
            dueDateSource: result.dueDate ? "enrichment" : null,
            // Explicit, so background enrichment doesn't count as a touch.
            updatedAt: note.updatedAt,
          },
        });
      }

      await pruneOrphans(tx);
      return "applied";
    });
  }
}

// With `none`, nothing is scheduled at all, so captures pay no extra DB work.
export function schedulerFor(
  enricher: Enricher,
  service: EnrichmentService,
): EnrichmentScheduler {
  return enricher instanceof NoneEnricher ? noEnrichment : service;
}
