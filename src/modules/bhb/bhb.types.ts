import { z } from "zod";

// ── Shared party schema ───────────────────────────────────────────────────────

export const partySchema = z.object({
  name:          z.string().min(1).max(140),
  account:       z.string().optional(),
  bic:           z.string().regex(/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/).optional(),
  address:       z.string().optional(),
  city:          z.string().optional(),
  country:       z.string().length(2).optional(),
  iban:          z.string().optional(),
  lei:           z.string().optional(),
});

// ── Core transfer input (shared across all formats) ───────────────────────────

export const bhbTransferInputSchema = z.object({
  // Identifiers
  reference:         z.string().min(1).max(35),   // TRN / field 20
  relatedReference:  z.string().max(35).optional(), // field 21 (MT202)
  uetr:              z.string().uuid().optional(),  // ISO 20022 unique end-to-end txn ref
  contractRef:       z.string().max(35).optional(),

  // Value
  currency:          z.string().length(3).regex(/^[A-Z]{3}$/),
  amount:            z.string().regex(/^\d+(\.\d{1,2})?$/),
  valueDate:         z.string().regex(/^\d{4}-\d{2}-\d{2}$/),  // ISO date

  // Parties
  orderingCustomer:  partySchema,
  orderingBank:      partySchema.optional(),
  intermediaryBank:  partySchema.optional(),   // field 56A
  creditorAgent:     partySchema.optional(),   // field 57 / creditor agent
  beneficiary:       partySchema,

  // Instructions
  chargeBearer:      z.enum(["OUR", "SHA", "BEN"]).default("SHA"),
  remittanceInfo:    z.string().max(140).optional(),
  purposeCode:       z.string().max(4).optional(),

  // Sender / receiver BICs (for SWIFT block headers)
  senderBic:         z.string().optional(),
  receiverBic:       z.string().optional(),

  // Additional for KTT
  transactionType:   z.enum(["CREDIT", "DEBIT"]).default("CREDIT"),
  bankOperationCode: z.string().default("CRED"),
});

export type BhbTransferInput = z.infer<typeof bhbTransferInputSchema>;
export type BhbParty = z.infer<typeof partySchema>;

// ── Output format selector ────────────────────────────────────────────────────

export const BHB_FORMATS = [
  "CSV",           // Sample 0  — MT103STP CSV
  "KTT_199",       // KTT pre-advise
  "KTT_103",       // KTT cash transfer
  "KTT_202",       // KTT settlement instruction
  "KTT_940",       // KTT account statement
  "JSON_A",        // Sample A  — MT103STP JSON
  "JSON_B",        // Sample B  — MT103STP JSON-RPC 2.0
  "JSON_C",        // Sample C  — MT103STP + beneficiary info JSON
  "JSON_D",        // Sample D  — MT103STP + beneficiary info JSON-RPC 2.0
  "JSON_E",        // Sample E  — pacs.008 basic JSON
  "JSON_F",        // Sample F  — pacs.008.001.09 + BAH JSON
  "XML_1",         // Sample 1  — pacs.008.001.08 XML
  "XML_2",         // Sample 2  — pacs.008.001.08 non-SWIFT FI XML
  "XML_3",         // Sample 3  — pacs.008.001.08 + AppHdr XML
  "XML_4",         // Sample 4  — pacs.008.001.10 XML
] as const;

export type BhbFormat = typeof BHB_FORMATS[number];
