import type { Enricher } from "./enricher";
import { NoneEnricher } from "./none-enricher";

// Each provider is imported only by its own factory, so network-capable code is loaded
// only when that provider is configured.
const providers: Record<string, () => Enricher> = {
  none: () => new NoneEnricher(),
};

export function createEnricher(name: string | undefined): Enricher {
  const key = name?.trim() || "none";
  const create = Object.hasOwn(providers, key) ? providers[key] : undefined;
  if (!create) {
    throw new Error(
      `Unknown WHEN_ENRICHER "${name}"; expected one of: ${Object.keys(providers).join(", ")}`,
    );
  }
  return create();
}
