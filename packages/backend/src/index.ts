import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { appDb } from "./db/pool.js";
import {
  buildDefaultIndexerContracts,
  createIndexer,
  createViemIndexerClient,
  startIndexerPolling,
} from "./services/indexer.js";

const app = await buildApp();

let stopIndexer: (() => void) | null = null;

if (env.INDEXER_ENABLED) {
  const contracts = buildDefaultIndexerContracts();
  if (contracts.length > 0) {
    const indexer = createIndexer({
      db: appDb,
      client: createViemIndexerClient(),
      contracts,
      chainId: env.CHAIN_ID,
    });
    const poller = startIndexerPolling(indexer, env.INDEXER_POLL_MS, app.log);
    stopIndexer = poller.stop;
    app.log.info({ contracts: contracts.map((c) => c.key) }, "indexer polling started");
  } else {
    app.log.warn("INDEXER_ENABLED=true but no contract addresses are configured — indexer not started");
  }
}

app.addHook("onClose", async () => {
  stopIndexer?.();
  await appDb.close();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(`Veyro backend ready — docs at http://localhost:${env.PORT}/docs`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
