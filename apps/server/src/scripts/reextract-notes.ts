import { db } from "../db";
import { enrichmentService } from "../enrichment/configured-enrichment";
import { NoteService } from "../services/note-service";
import { reextractAllNotes } from "../services/reextraction";
import { parseReextractArgs } from "./reextract-args";

async function main() {
  const { timeZone } = parseReextractArgs(process.argv.slice(2));

  const summary = await reextractAllNotes(db, new NoteService(db), enrichmentService, {
    timeZone,
    log: console.error,
  });
  console.log(
    `Re-extracted ${summary.total} notes in ${timeZone}: ${summary.failed} failed, ` +
      `enrichment ${JSON.stringify(summary.outcomes)}`,
  );
  return summary.failed > 0 ? 1 : 0;
}

main()
  .then(async (exitCode) => {
    await db.$disconnect();
    process.exit(exitCode);
  })
  .catch(async (error) => {
    console.error(error);
    await db.$disconnect();
    process.exit(1);
  });
