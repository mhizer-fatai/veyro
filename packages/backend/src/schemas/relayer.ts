import { z } from "zod";

/** Body for POST /api/v1/relayer/gas (entire body is optional). */
export const gasRequestBody = z.object({
  reason: z.string().trim().min(1).max(40).optional(),
});
