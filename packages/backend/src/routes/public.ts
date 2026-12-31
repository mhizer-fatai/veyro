import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CHAIN_ID } from "../config/deployment.js";
import { routeSchema } from "../http/schema.js";
import * as indexerRepo from "../repositories/indexer.js";
import type { RouteContext } from "./context.js";

const TAGS = ["public"];
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** Public, read-only chain facts the web app may ask without an account. Nothing here is private. */
export async function publicRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db } = opts.ctx;

  app.get(
    "/vaults/:address/blocks",
    {
      schema: routeSchema({
        tags: TAGS,
        summary: "Blocks where the indexer saw events for a vault (hints for reading old, pruned logs)",
        params: z.object({ address: z.string() }),
      }),
    },
    async (request) => {
      const raw = String((request.params as { address?: string }).address ?? "").toLowerCase();
      if (!ADDRESS.test(raw)) return { address: raw, blocks: [] };
      return { address: raw, blocks: await indexerRepo.listEventBlocks(db, CHAIN_ID, raw) };
    },
  );
}
