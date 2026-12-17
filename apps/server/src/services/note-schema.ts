import { z } from "zod";

// Not `.trim()`: the raw text is stored exactly as typed, so blank-checking must not
// transform it.
export const noteTextFields = z.object({
  text: z.string().refine((text) => text.trim().length > 0, "Text is required"),
  // Not validated as a zone name: an unknown zone falls back to the server's zone rather
  // than failing the capture.
  timeZone: z.string().optional(),
});

export const noteCompletedFields = z.object({
  completed: z.boolean(),
});

export type NoteTextInput = z.infer<typeof noteTextFields>;
export type NoteCompletedInput = z.infer<typeof noteCompletedFields>;
