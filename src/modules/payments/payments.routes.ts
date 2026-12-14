import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ValidationError } from "../../core/errors.js";
import { sendSuccess } from "../../shared/utils/response.js";
import { parseMt94x } from "../swift-mt/mt940-942.parser.js";
import { parseCamt052 } from "./camt.052.parser.js";
import type { PaymentIngestionService } from "./payment-ingestion.service.js";
import type { IngestInput } from "./payment.types.js";

/**
 * Inbound receiving routes.
 * Base path: /payments
 *
 *   POST /payments/ingest                  — ingest one payment (MT103/MT202/camt.054)
 *   POST /payments/statements/parse        — parse an MT940/MT942 statement (no persistence)
 *   POST /payments/balance-reports/parse   — parse a camt.052 balance report (no persistence)
 */
export function registerPaymentsRoutes(app: FastifyInstance, service: PaymentIngestionService): void {
  app.post("/payments/ingest", { preHandler: app.authenticate }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body ?? {}) as { rawMessage?: unknown; payment?: unknown; merchantId?: unknown };

    const input: IngestInput = {};
    if (typeof body.rawMessage === "string") input.rawMessage = body.rawMessage;
    if (typeof body.merchantId === "string") input.merchantId = body.merchantId;
    if (body.payment && typeof body.payment === "object") input.payment = body.payment as IngestInput["payment"];

    if (!input.rawMessage && !input.payment) {
      throw new ValidationError("rawMessage or payment is required");
    }

    const result = await service.ingest(input);
    return sendSuccess(reply, result);
  });

  app.post("/payments/statements/parse", { preHandler: app.authenticate }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body ?? {}) as { message?: unknown };
    if (typeof body.message !== "string" || body.message.trim() === "") {
      throw new ValidationError("message is required");
    }
    return sendSuccess(reply, parseMt94x(body.message));
  });

  app.post("/payments/balance-reports/parse", { preHandler: app.authenticate }, async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body ?? {}) as { xml?: unknown };
    if (typeof body.xml !== "string" || body.xml.trim() === "") {
      throw new ValidationError("xml is required");
    }
    return sendSuccess(reply, parseCamt052(body.xml));
  });
}
