import { db } from "../src/db";
import { NoteService } from "../src/services/note-service";

const noteTexts = [
  "Ideas for the team offsite",
  "Call the dentist tomorrow 14:00",
  "Renew passport next month",
  "Ask @Alex about the #budget review on Friday",
  "Send @Alex the #budget draft",
  "Pick up dry cleaning",
];

async function main() {
  const service = new NoteService(db);
  const created = [];
  for (const text of noteTexts) {
    created.push(await service.create(text));
  }
  await service.setCompleted(created[created.length - 1].id, true);
}

main()
  .then(async () => {
    await db.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await db.$disconnect();
    process.exit(1);
  });
