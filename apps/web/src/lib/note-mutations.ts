import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTRPC } from "../trpc";

// Each hook's onSuccess returns the invalidation promise so the mutation stays pending until the
// refetched list has landed; otherwise a row would briefly show its stale text/group.

function useInvalidateNotesList() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: trpc.notes.list.queryKey() });
}

export function useCreateNoteMutation() {
  const trpc = useTRPC();
  const invalidateList = useInvalidateNotesList();
  return useMutation(trpc.notes.create.mutationOptions({ onSuccess: invalidateList }));
}

export function useUpdateNoteMutation() {
  const trpc = useTRPC();
  const invalidateList = useInvalidateNotesList();
  return useMutation(trpc.notes.update.mutationOptions({ onSuccess: invalidateList }));
}

export function useSetNoteCompletedMutation() {
  const trpc = useTRPC();
  const invalidateList = useInvalidateNotesList();
  return useMutation(trpc.notes.setCompleted.mutationOptions({ onSuccess: invalidateList }));
}
