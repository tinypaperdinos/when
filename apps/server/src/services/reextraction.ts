import type { PrismaClient } from "@prisma/client";
import type { EnrichOutcome, EnrichmentService } from "./enrichment-service";
import type { NoteService } from "./note-service";

export interface ReextractionSummary {
  total: number;
  failed: number;
  outcomes: Record<EnrichOutcome, number>;
}

export async function reextractAllNotes(
  db: PrismaClient,
  noteService: NoteService,
  enrichmentService: EnrichmentService,
  { timeZone, log }: { timeZone?: string; log: (message: string, error: unknown) => void },
): Promise<ReextractionSummary> {
  const notes = await db.note.findMany({
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const summary: ReextractionSummary = {
    total: notes.length,
    failed: 0,
    outcomes: { applied: 0, missing: 0, stale: 0, invalid: 0 },
  };

  for (const { id } of notes) {
    try {
      await noteService.reextract(id, timeZone);
      summary.outcomes[await enrichmentService.enrich(id, timeZone)] += 1;
    } catch (error) {
      summary.failed += 1;
      log(`Re-extraction failed for note ${id}`, error);
    }
  }
  return summary;
}
