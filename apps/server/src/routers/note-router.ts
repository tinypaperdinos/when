import { router, publicProcedure } from "../trpc";
import { db } from "../db";
import { enrichmentScheduler } from "../enrichment/configured-enrichment";
import { NoteService } from "../services/note-service";
import { idInput } from "../services/schema-helpers";
import { noteCompletedFields, noteTextFields } from "../services/note-schema";

const updateInput = idInput.extend(noteTextFields.shape);
const setCompletedInput = idInput.extend(noteCompletedFields.shape);

function noteService() {
  return new NoteService(db, { enrichment: enrichmentScheduler });
}

export const notesRouter = router({
  list: publicProcedure.query(() => noteService().list()),

  create: publicProcedure
    .input(noteTextFields)
    .mutation(({ input }) => noteService().create(input.text, input.timeZone)),

  update: publicProcedure
    .input(updateInput)
    .mutation(({ input }) => noteService().update(input.id, input.text, input.timeZone)),

  setCompleted: publicProcedure
    .input(setCompletedInput)
    .mutation(({ input }) => noteService().setCompleted(input.id, input.completed)),

  delete: publicProcedure
    .input(idInput)
    .mutation(({ input }) => noteService().delete(input.id)),
});
