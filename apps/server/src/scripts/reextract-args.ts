import { parseArgs } from "node:util";
import { resolveTimeZone, serverTimeZone } from "../extraction/time-zone";

export interface ReextractArgs {
  timeZone: string;
}

// resolveTimeZone silently falls back to the server zone; a typo here would re-extract
// every note in the wrong zone, so an unknown zone is rejected instead.
export function parseReextractArgs(args: string[]): ReextractArgs {
  const { values } = parseArgs({ args, options: { "time-zone": { type: "string" } } });
  const requested = values["time-zone"];
  if (requested === undefined) return { timeZone: serverTimeZone() };
  if (resolveTimeZone(requested) !== requested) {
    throw new Error(`Unknown time zone "${requested}"`);
  }
  return { timeZone: requested };
}
