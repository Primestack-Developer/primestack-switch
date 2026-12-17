import type { BhbTransferInput, BhbFormat } from "./bhb.types.js";
import {
  buildCsv,
  buildKtt199, buildKtt103, buildKtt202, buildKtt940,
  buildJsonA, buildJsonB, buildJsonC, buildJsonD,
  buildJsonE, buildJsonF,
  buildXml1, buildXml2, buildXml3, buildXml4,
} from "./bhb.builder.js";

export interface BhbGenerateResult {
  format:      BhbFormat;
  contentType: string;
  filename:    string;
  content:     string;
}

export class BhbService {

  generate(input: BhbTransferInput, format: BhbFormat): BhbGenerateResult {
    const ref = input.reference.replace(/[^a-zA-Z0-9_-]/g, "_");

    switch (format) {
      // ── CSV ──────────────────────────────────────────────────────
      case "CSV":
        return {
          format,
          contentType: "text/csv; charset=utf-8",
          filename:    `MT103STP_${ref}.csv`,
          content:     buildCsv(input),
        };

      // ── Telex KTT ────────────────────────────────────────────────
      case "KTT_199":
        return {
          format,
          contentType: "text/plain; charset=utf-8",
          filename:    `KTT_199_${ref}.txt`,
          content:     buildKtt199(input),
        };
      case "KTT_103":
        return {
          format,
          contentType: "text/plain; charset=utf-8",
          filename:    `KTT_103_${ref}.txt`,
          content:     buildKtt103(input),
        };
      case "KTT_202":
        return {
          format,
          contentType: "text/plain; charset=utf-8",
          filename:    `KTT_202_${ref}.txt`,
          content:     buildKtt202(input),
        };
      case "KTT_940":
        return {
          format,
          contentType: "text/plain; charset=utf-8",
          filename:    `KTT_940_${ref}.txt`,
          content:     buildKtt940(input),
        };

      // ── JSON variants ────────────────────────────────────────────
      case "JSON_A":
        return {
          format,
          contentType: "application/json; charset=utf-8",
          filename:    `MT103STP_A_${ref}.json`,
          content:     JSON.stringify(buildJsonA(input), null, 2),
        };
      case "JSON_B":
        return {
          format,
          contentType: "application/json; charset=utf-8",
          filename:    `MT103STP_B_JSONRPC_${ref}.json`,
          content:     JSON.stringify(buildJsonB(input), null, 2),
        };
      case "JSON_C":
        return {
          format,
          contentType: "application/json; charset=utf-8",
          filename:    `MT103STP_C_${ref}.json`,
          content:     JSON.stringify(buildJsonC(input), null, 2),
        };
      case "JSON_D":
        return {
          format,
          contentType: "application/json; charset=utf-8",
          filename:    `MT103STP_D_JSONRPC_${ref}.json`,
          content:     JSON.stringify(buildJsonD(input), null, 2),
        };
      case "JSON_E":
        return {
          format,
          contentType: "application/json; charset=utf-8",
          filename:    `pacs008_E_${ref}.json`,
          content:     JSON.stringify(buildJsonE(input), null, 2),
        };
      case "JSON_F":
        return {
          format,
          contentType: "application/json; charset=utf-8",
          filename:    `pacs008_F_BAH_${ref}.json`,
          content:     JSON.stringify(buildJsonF(input), null, 2),
        };

      // ── XML variants ─────────────────────────────────────────────
      case "XML_1":
        return {
          format,
          contentType: "application/xml; charset=utf-8",
          filename:    `pacs008_001_08_1_${ref}.xml`,
          content:     buildXml1(input),
        };
      case "XML_2":
        return {
          format,
          contentType: "application/xml; charset=utf-8",
          filename:    `pacs008_001_08_2_nonSWIFT_${ref}.xml`,
          content:     buildXml2(input),
        };
      case "XML_3":
        return {
          format,
          contentType: "application/xml; charset=utf-8",
          filename:    `pacs008_001_08_3_AppHdr_${ref}.xml`,
          content:     buildXml3(input),
        };
      case "XML_4":
        return {
          format,
          contentType: "application/xml; charset=utf-8",
          filename:    `pacs008_001_10_4_${ref}.xml`,
          content:     buildXml4(input),
        };

      default:
        throw new Error(`Unknown BHB format: ${format}`);
    }
  }

  /**
   * Generate all 14 formats in one call.
   * Returns an array of results — useful for the admin download page.
   */
  generateAll(input: BhbTransferInput): BhbGenerateResult[] {
    const formats: BhbFormat[] = [
      "CSV",
      "KTT_199","KTT_103","KTT_202","KTT_940",
      "JSON_A","JSON_B","JSON_C","JSON_D","JSON_E","JSON_F",
      "XML_1","XML_2","XML_3","XML_4",
    ];
    return formats.map((f) => this.generate(input, f));
  }
}
