import { parseArgs } from "node:util";
import { db } from "../db";
import { enrichmentService } from "../enrichment/configured-enrichment";
import { resolveTimeZone } from "../extraction/time-zone";
import { NoteService } from "../services/note-service";
import { reextractAllNotes } from "../services/reextraction";

async function main() {
  const { values } = parseArgs({ options: { "time-zone": { type: "string" } } });
  const timeZone = resolveTimeZone(values["time-zone"]);
  if (values["time-zone"] && timeZone !== values["time-zone"]) {
    throw new Error(`Unknown time zone "${values["time-zone"]}"`);
  }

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
