import { router } from "../trpc";
import { notesRouter } from "./note-router";

export const appRouter = router({
  notes: notesRouter,
});

export type AppRouter = typeof appRouter;
