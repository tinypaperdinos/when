import { router, publicProcedure } from "../trpc";
import { db } from "../db";
import { NoteService } from "../services/note-service";
import { idInput } from "../services/schema-helpers";
import { noteCompletedFields, noteTextFields } from "../services/note-schema";

const updateInput = idInput.extend(noteTextFields.shape);
const setCompletedInput = idInput.extend(noteCompletedFields.shape);

export const notesRouter = router({
  list: publicProcedure.query(() => new NoteService(db).list()),

  create: publicProcedure
    .input(noteTextFields)
    .mutation(({ input }) => new NoteService(db).create(input.text, input.timeZone)),

  update: publicProcedure
    .input(updateInput)
    .mutation(({ input }) => new NoteService(db).update(input.id, input.text, input.timeZone)),

  setCompleted: publicProcedure
    .input(setCompletedInput)
    .mutation(({ input }) => new NoteService(db).setCompleted(input.id, input.completed)),

  delete: publicProcedure
    .input(idInput)
    .mutation(({ input }) => new NoteService(db).delete(input.id)),
});
