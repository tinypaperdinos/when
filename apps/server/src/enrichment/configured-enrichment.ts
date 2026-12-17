import { db } from "../db";
import { EnrichmentService, schedulerFor } from "../services/enrichment-service";
import { createEnricher } from "./enricher-config";

export const enricher = createEnricher(process.env.WHEN_ENRICHER);
export const enrichmentService = new EnrichmentService(db, enricher);
export const enrichmentScheduler = schedulerFor(enricher, enrichmentService);
