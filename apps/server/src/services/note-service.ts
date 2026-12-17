import type { ExtractionSource, Note, Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { noEnrichment, type EnrichmentScheduler } from "../enrichment/enricher";
import { extractRules, normalizeMarkerKey, type RuleExtraction } from "../extraction/rule-extractor";
import { resolveTimeZone } from "../extraction/time-zone";
import { linkPerson, linkTopic, pruneOrphans } from "./derived-links";

type DbClient = PrismaClient | Prisma.TransactionClient;

const noteInclude = {
  people: { include: { person: true } },
  topics: { include: { topic: true } },
} satisfies Prisma.NoteInclude;

type NoteWithLinks = Prisma.NoteGetPayload<{ include: typeof noteInclude }>;

export interface LinkedName {
  id: string;
  name: string;
  source: ExtractionSource;
}

export interface NoteView {
  id: string;
  text: string;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  dueDate: Date | null;
  dueDateHasTime: boolean;
  dueDateSource: ExtractionSource | null;
  people: LinkedName[];
  topics: LinkedName[];
}

function byName(a: LinkedName, b: LinkedName) {
  const keyA = normalizeMarkerKey(a.name);
  const keyB = normalizeMarkerKey(b.name);
  return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
}

function toView(note: NoteWithLinks): NoteView {
  return {
    id: note.id,
    text: note.text,
    completedAt: note.completedAt,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    dueDate: note.dueDate,
    dueDateHasTime: note.dueDateHasTime,
    dueDateSource: note.dueDateSource,
    people: note.people
      .map(({ person, source }) => ({ id: person.id, name: person.name, source }))
      .sort(byName),
    topics: note.topics
      .map(({ topic, source }) => ({ id: topic.id, name: topic.name, source }))
      .sort(byName),
  };
}

function dueDateFields(extraction: RuleExtraction) {
  return {
    dueDate: extraction.dueDate,
    dueDateHasTime: extraction.dueDateHasTime,
    dueDateSource: extraction.dueDate ? ("rule" as const) : null,
  };
}

// Without a rule date, an enrichment date stays until the re-enrichment scheduled by the
// edit refreshes or clears it, like enrichment links do.
function dueDateFieldsOnEdit(note: Note, extraction: RuleExtraction) {
  if (!extraction.dueDate && note.dueDateSource === "enrichment") return {};
  return dueDateFields(extraction);
}

function orNotFound<T>(note: T | null, id: string): T {
  if (!note) {
    throw new TRPCError({ code: "NOT_FOUND", message: `Note ${id} not found` });
  }
  return note;
}

export interface NoteServiceOptions {
  // Relative dates resolve against the note's createdAt, seen in the timezone sent with
  // the request; the injectable clock lets create() use one instant for both and keeps
  // tests deterministic.
  now?: () => Date;
  enrichment?: EnrichmentScheduler;
}

export class NoteService {
  private readonly now: () => Date;
  private readonly enrichment: EnrichmentScheduler;

  constructor(
    private readonly db: PrismaClient,
    { now = () => new Date(), enrichment = noEnrichment }: NoteServiceOptions = {},
  ) {
    this.now = now;
    this.enrichment = enrichment;
  }

  async list(): Promise<NoteView[]> {
    const notes = await this.db.note.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: noteInclude,
    });
    return notes.map(toView);
  }

  // Enrichment is scheduled only after the transaction commits, so the job never sees an
  // uncommitted or rolled-back note.
  async create(text: string, timeZone?: string): Promise<NoteView> {
    const createdAt = this.now();
    const extraction = extractRules(text, {
      instant: createdAt,
      timeZone: resolveTimeZone(timeZone),
    });

    const view = await this.db.$transaction(async (tx) => {
      const note = await tx.note.create({
        data: { text, createdAt, ...dueDateFields(extraction) },
      });
      await this.linkMarkers(tx, note.id, extraction);
      return this.findView(tx, note.id);
    });
    this.enrichment.schedule(view.id, timeZone);
    return view;
  }

  async update(id: string, text: string, timeZone?: string): Promise<NoteView> {
    const view = await this.db.$transaction(async (tx) => {
      const note = await this.findNoteOrThrow(tx, id);
      await this.applyRuleExtraction(tx, note, text, timeZone, { keepUpdatedAt: false });
      return this.findView(tx, id);
    });
    this.enrichment.schedule(view.id, timeZone);
    return view;
  }

  // Re-runs the rule stage on the stored text without counting as an edit: updatedAt is
  // kept and no enrichment is scheduled.
  reextract(id: string, timeZone?: string): Promise<NoteView> {
    return this.db.$transaction(async (tx) => {
      const note = await this.findNoteOrThrow(tx, id);
      await this.applyRuleExtraction(tx, note, note.text, timeZone, { keepUpdatedAt: true });
      return this.findView(tx, id);
    });
  }

  // Single conditional writes instead of read-then-update: a concurrent delete can only
  // surface in the final read, as NOT_FOUND, never as a failed update.
  async setCompleted(id: string, completed: boolean): Promise<NoteView> {
    if (completed) {
      await this.db.note.updateMany({
        where: { id, completedAt: null },
        data: { completedAt: this.now() },
      });
    } else {
      await this.db.note.updateMany({ where: { id }, data: { completedAt: null } });
    }
    return this.findView(this.db, id);
  }

  delete(id: string): Promise<{ id: string }> {
    return this.db.$transaction(async (tx) => {
      await this.findNoteOrThrow(tx, id);
      await tx.note.delete({ where: { id } });
      await pruneOrphans(tx);
      return { id };
    });
  }

  private async applyRuleExtraction(
    tx: Prisma.TransactionClient,
    note: Note,
    text: string,
    timeZone: string | undefined,
    { keepUpdatedAt }: { keepUpdatedAt: boolean },
  ) {
    const extraction = extractRules(text, {
      instant: note.createdAt,
      timeZone: resolveTimeZone(timeZone),
    });

    // Only rule links: enrichment links survive the edit until re-enrichment replaces them.
    await tx.notePerson.deleteMany({ where: { noteId: note.id, source: "rule" } });
    await tx.noteTopic.deleteMany({ where: { noteId: note.id, source: "rule" } });
    await tx.note.update({
      where: { id: note.id },
      data: {
        text,
        ...dueDateFieldsOnEdit(note, extraction),
        // Setting @updatedAt explicitly suppresses Prisma's automatic bump.
        ...(keepUpdatedAt && { updatedAt: note.updatedAt }),
      },
    });
    await this.linkMarkers(tx, note.id, extraction);
    await pruneOrphans(tx);
  }

  private async findNoteOrThrow(client: DbClient, id: string) {
    return orNotFound(await client.note.findUnique({ where: { id } }), id);
  }

  private async findView(client: DbClient, id: string): Promise<NoteView> {
    const note = await client.note.findUnique({ where: { id }, include: noteInclude });
    return toView(orNotFound(note, id));
  }

  private async linkMarkers(
    tx: Prisma.TransactionClient,
    noteId: string,
    extraction: RuleExtraction,
  ) {
    for (const name of extraction.people) {
      await linkPerson(tx, noteId, name, "rule");
    }
    for (const name of extraction.topics) {
      await linkTopic(tx, noteId, name, "rule");
    }
  }
}
