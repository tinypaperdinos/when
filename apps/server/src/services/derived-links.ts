import type { ExtractionSource, Prisma } from "@prisma/client";
import { normalizeMarkerKey } from "../extraction/rule-extractor";

// Upserts so a rule link takes over an existing enrichment link, while an enrichment
// link never downgrades a rule link.
function linkUpdate(source: ExtractionSource) {
  return source === "rule" ? { source: "rule" as const } : {};
}

export async function linkPerson(
  tx: Prisma.TransactionClient,
  noteId: string,
  name: string,
  source: ExtractionSource,
) {
  const key = normalizeMarkerKey(name);
  const person = await tx.person.upsert({
    where: { key },
    create: { key, name },
    update: {},
  });
  await tx.notePerson.upsert({
    where: { noteId_personId: { noteId, personId: person.id } },
    create: { noteId, personId: person.id, source },
    update: linkUpdate(source),
  });
}

export async function linkTopic(
  tx: Prisma.TransactionClient,
  noteId: string,
  name: string,
  source: ExtractionSource,
) {
  const key = normalizeMarkerKey(name);
  const topic = await tx.topic.upsert({
    where: { key },
    create: { key, name },
    update: {},
  });
  await tx.noteTopic.upsert({
    where: { noteId_topicId: { noteId, topicId: topic.id } },
    create: { noteId, topicId: topic.id, source },
    update: linkUpdate(source),
  });
}

// People/topics are derived data: once no note links them, no text supports them.
export async function pruneOrphans(tx: Prisma.TransactionClient) {
  await tx.person.deleteMany({ where: { notes: { none: {} } } });
  await tx.topic.deleteMany({ where: { notes: { none: {} } } });
}
