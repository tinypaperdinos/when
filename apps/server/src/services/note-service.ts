import type { ExtractionSource, Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { extractRules, normalizeMarkerKey, type RuleExtraction } from "../extraction/rule-extractor";
import { resolveTimeZone } from "../extraction/time-zone";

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

function orNotFound<T>(note: T | null, id: string): T {
  if (!note) {
    throw new TRPCError({ code: "NOT_FOUND", message: `Note ${id} not found` });
  }
  return note;
}

export class NoteService {
  // Relative dates resolve against the note's createdAt, seen in the timezone sent with
  // the request; the injectable clock lets create() use one instant for both and keeps
  // tests deterministic.
  constructor(
    private readonly db: PrismaClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(): Promise<NoteView[]> {
    const notes = await this.db.note.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: noteInclude,
    });
    return notes.map(toView);
  }

  create(text: string, timeZone?: string): Promise<NoteView> {
    const createdAt = this.now();
    const extraction = extractRules(text, {
      instant: createdAt,
      timeZone: resolveTimeZone(timeZone),
    });

    return this.db.$transaction(async (tx) => {
      const note = await tx.note.create({
        data: { text, createdAt, ...dueDateFields(extraction) },
      });
      await this.linkMarkers(tx, note.id, extraction);
      return this.findView(tx, note.id);
    });
  }

  update(id: string, text: string, timeZone?: string): Promise<NoteView> {
    return this.db.$transaction(async (tx) => {
      const note = await this.findNoteOrThrow(tx, id);
      const extraction = extractRules(text, {
        instant: note.createdAt,
        timeZone: resolveTimeZone(timeZone),
      });

      await tx.notePerson.deleteMany({ where: { noteId: id, source: "rule" } });
      await tx.noteTopic.deleteMany({ where: { noteId: id, source: "rule" } });
      await tx.note.update({ where: { id }, data: { text, ...dueDateFields(extraction) } });
      await this.linkMarkers(tx, id, extraction);
      await this.pruneOrphans(tx);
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
      await this.pruneOrphans(tx);
      return { id };
    });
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
      const person = await tx.person.upsert({
        where: { key: normalizeMarkerKey(name) },
        create: { key: normalizeMarkerKey(name), name },
        update: {},
      });
      await tx.notePerson.create({ data: { noteId, personId: person.id, source: "rule" } });
    }
    for (const name of extraction.topics) {
      const topic = await tx.topic.upsert({
        where: { key: normalizeMarkerKey(name) },
        create: { key: normalizeMarkerKey(name), name },
        update: {},
      });
      await tx.noteTopic.create({ data: { noteId, topicId: topic.id, source: "rule" } });
    }
  }

  // People/topics are derived data: once no note links them, no text supports them.
  private async pruneOrphans(tx: Prisma.TransactionClient) {
    await tx.person.deleteMany({ where: { notes: { none: {} } } });
    await tx.topic.deleteMany({ where: { notes: { none: {} } } });
  }
}
