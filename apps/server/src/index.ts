import { createApp } from "./app";
import { enricher } from "./enrichment/configured-enrichment";

const app = createApp();

const port = process.env.PORT ?? 3001;

app.listen(port, () => {
  console.log(`server listening on http://localhost:${port}`);
  console.log(`enrichment: ${enricher.name}`);
});
