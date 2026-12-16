import type { ExtractionSource, Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { extractRules, normalizeMarkerKey, type RuleExtraction } from "../extraction/rule-extractor";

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

export class NoteService {
  // Relative dates resolve against the note's createdAt, so the injectable clock lets
  // create() use one instant for both and keeps tests deterministic.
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

  create(text: string): Promise<NoteView> {
    const createdAt = this.now();
    const extraction = extractRules(text, createdAt);

    return this.db.$transaction(async (tx) => {
      const note = await tx.note.create({
        data: { text, createdAt, ...dueDateFields(extraction) },
      });
      await this.linkMarkers(tx, note.id, extraction);
      return this.findView(tx, note.id);
    });
  }

  update(id: string, text: string): Promise<NoteView> {
    return this.db.$transaction(async (tx) => {
      const note = await this.findNoteOrThrow(tx, id);
      const extraction = extractRules(text, note.createdAt);

      await tx.notePerson.deleteMany({ where: { noteId: id, source: "rule" } });
      await tx.noteTopic.deleteMany({ where: { noteId: id, source: "rule" } });
      await tx.note.update({ where: { id }, data: { text, ...dueDateFields(extraction) } });
      await this.linkMarkers(tx, id, extraction);
      await this.pruneOrphans(tx);
      return this.findView(tx, id);
    });
  }

  async setCompleted(id: string, completed: boolean): Promise<NoteView> {
    const note = await this.findNoteOrThrow(this.db, id);
    const completedAt = completed ? (note.completedAt ?? this.now()) : null;
    const updated = await this.db.note.update({
      where: { id },
      data: { completedAt },
      include: noteInclude,
    });
    return toView(updated);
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
    const note = await client.note.findUnique({ where: { id } });
    if (!note) {
      throw new TRPCError({ code: "NOT_FOUND", message: `Note ${id} not found` });
    }
    return note;
  }

  private async findView(client: DbClient, id: string): Promise<NoteView> {
    const note = await client.note.findUniqueOrThrow({ where: { id }, include: noteInclude });
    return toView(note);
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
