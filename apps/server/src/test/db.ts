import type { PrismaClient } from "@prisma/client";

export async function resetNotes(db: PrismaClient) {
  await db.notePerson.deleteMany();
  await db.noteTopic.deleteMany();
  await db.note.deleteMany();
  await db.person.deleteMany();
  await db.topic.deleteMany();
}
