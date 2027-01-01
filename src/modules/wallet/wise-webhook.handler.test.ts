import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { ValidationError } from "../../core/errors.js";
import { handleWiseWebhook } from "./wise-webhook.handler.js";

const prisma = {} as PrismaClient;

describe("handleWiseWebhook signature gate", () => {
  it.each([
    "balances#update",
    "incoming-transfer#credited",
    "bulk-settlement#payment-received",
  ])("rejects %s when X-Signature-SHA256 is missing", async (eventType) => {
    const body = Buffer.from(JSON.stringify({ event_type: eventType, data: {} }));
    await expect(handleWiseWebhook(prisma, body, undefined, "127.0.0.1")).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects a non-JSON body before any ledger call", async () => {
    await expect(handleWiseWebhook(prisma, Buffer.from("not-json"), undefined, "127.0.0.1")).rejects.toThrow(
      /not valid JSON/,
    );
  });
});
