import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { gasRequestBody } from "../schemas/relayer.js";
import * as controller from "../controllers/relayer.js";
import type { RouteContext } from "./context.js";

const TAGS = ["relayer"];

export async function relayerRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { services, rateLimits } = opts.ctx;
  const service = services.relayer;

  app.get(
    "/status",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Gas Station relayer status for the authenticated wallet (never exposes the private key)",
        security: bearerSecurity,
      }),
    },
    async (request) => controller.getRelayerStatus(service, request.auth!),
  );

  app.post(
    "/gas",
    {
      preHandler: [requireAuth],
      config: { rateLimit: rateLimits.relayerGas },
      schema: routeSchema({
        tags: TAGS,
        summary: "Request a tBNB gas drip (cooldown + daily budget enforced)",
        security: bearerSecurity,
      }),
    },
    async (request) => {
      const body = parseInput(gasRequestBody, request.body ?? {});
      const ipHash = createHash("sha256").update(`veyro-gas:${request.ip ?? "unknown"}`).digest("hex");
      return controller.requestGas(service, request.auth!, { ipHash, reason: body.reason });
    },
  );
}
