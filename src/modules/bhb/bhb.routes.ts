import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { BhbService } from "./bhb.service.js";
import { bhbTransferInputSchema, BHB_FORMATS, type BhbFormat } from "./bhb.types.js";
import { sendSuccess, sendCreated } from "../../shared/utils/response.js";
import { ForbiddenError, ValidationError } from "../../core/errors.js";

const ALLOWED_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "OPERATOR"]);

function assertRole(request: FastifyRequest): void {
  const role = (request.user as { role?: string } | undefined)?.role;
  if (!role || !ALLOWED_ROLES.has(role)) {
    throw new ForbiddenError("Your role cannot generate transfer files");
  }
}

export function registerBhbRoutes(app: FastifyInstance, service: BhbService): void {

  /**
   * POST /bhb/generate
   * Generate a single transfer file in the requested format.
   *
   * Body: { format: BhbFormat, transfer: BhbTransferInput }
   *
   * Returns the file as a download (Content-Disposition: attachment)
   * when ?download=true, otherwise returns JSON with the file content.
   */
  app.post(
    "/bhb/generate",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertRole(request);

      const bodySchema = z.object({
        format:   z.enum(BHB_FORMATS),
        transfer: bhbTransferInputSchema,
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid BHB generate request", { errors: parsed.error.errors });
      }

      const { format, transfer } = parsed.data;
      const result = service.generate(transfer, format as BhbFormat);

      const download = (request.query as Record<string, string>).download === "true";
      if (download) {
        return reply
          .header("Content-Type", result.contentType)
          .header("Content-Disposition", `attachment; filename="${result.filename}"`)
          .header("Cache-Control", "no-store")
          .send(result.content);
      }

      return sendCreated(reply, {
        format:      result.format,
        filename:    result.filename,
        contentType: result.contentType,
        content:     result.content,
      });
    },
  );

  /**
   * POST /bhb/generate-all
   * Generate all 14 formats in one call.
   * Returns an array of { format, filename, contentType, content }.
   */
  app.post(
    "/bhb/generate-all",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertRole(request);

      const parsed = bhbTransferInputSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid transfer data", { errors: parsed.error.errors });
      }

      const results = service.generateAll(parsed.data);
      return sendSuccess(reply, {
        count:   results.length,
        formats: results.map((r) => ({
          format:      r.format,
          filename:    r.filename,
          contentType: r.contentType,
          content:     r.content,
        })),
      });
    },
  );

  /**
   * GET /bhb/formats
   * List all available format codes with descriptions.
   */
  app.get(
    "/bhb/formats",
    { preHandler: app.authenticate },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      return sendSuccess(reply, {
        formats: [
          { code: "CSV",     sample: "0", type: "CSV",          description: "MT103STP Equivalent — Outgoing Transfer Instruction" },
          { code: "KTT_199", sample: "KTT", type: "Telex TXT", description: "Telex KTT 199 — Pre-advise" },
          { code: "KTT_103", sample: "KTT", type: "Telex TXT", description: "Telex KTT 103 — Cash Transfer" },
          { code: "KTT_202", sample: "KTT", type: "Telex TXT", description: "Telex KTT 202 — Settlement Instruction" },
          { code: "KTT_940", sample: "KTT", type: "Telex TXT", description: "Telex KTT 940 — Account Statement / Transaction Report" },
          { code: "JSON_A",  sample: "A",   type: "JSON",       description: "MT103STP Equivalent — CREDIT Transfer" },
          { code: "JSON_B",  sample: "B",   type: "JSON RPC 2.0", description: "MT103STP Equivalent — CREDIT Transfer (JSON-RPC)" },
          { code: "JSON_C",  sample: "C",   type: "JSON",       description: "MT103STP + Beneficiary Info (56A and 57)" },
          { code: "JSON_D",  sample: "D",   type: "JSON RPC 2.0", description: "MT103STP + Beneficiary Info (JSON-RPC)" },
          { code: "JSON_E",  sample: "E",   type: "JSON",       description: "Customer Credit Transfer pacs.008 basic JSON" },
          { code: "JSON_F",  sample: "F",   type: "JSON",       description: "ISO 20022 pacs.008.001.09 + CBPR BAH header" },
          { code: "XML_1",   sample: "1",   type: "XML",        description: "ISO 20022 pacs.008.001.08 — NexorONE native export" },
          { code: "XML_2",   sample: "2",   type: "XML",        description: "ISO 20022 pacs.008.001.08 — non-SWIFT FI ID" },
          { code: "XML_3",   sample: "3",   type: "XML",        description: "ISO 20022 pacs.008.001.08 — AppHdr + UETR + non-SWIFT FI ID" },
          { code: "XML_4",   sample: "4",   type: "XML",        description: "ISO 20022 pacs.008.001.10 — FI-to-FI V10" },
        ],
      });
    },
  );
}
