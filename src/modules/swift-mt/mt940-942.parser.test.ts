import { describe, expect, it } from "vitest";
import { detectMt94xType, parseMt94x, parseStatementLine } from "./mt940-942.parser.js";

/**
 * All statements below are synthetic. BICs, IBANs and references are invented
 * — they do not describe any real account, bank or counterparty.
 */

const MT940 = [
  "{1:F01BANKBEBBAXXX0000000000}",
  "{2:O940BANKDEFFXXXX00000000002101011200N}",
  "{4:",
  ":20:STMT-0001",
  ":25:DE89370400440532013000",
  ":28C:00001/001",
  ":60F:C210101EUR1000,00",
  ":61:2101020102C150,00NTRFNONREF//BANKREF001",
  ":86:INVOICE 4451",
  ":61:210103D50,00NTRFDEBITREF//BANKREF002",
  ":62F:C210103EUR1100,00",
  "-}",
].join("\n");

const MT942 = [
  "{1:F01BANKBEBBAXXX0000000000}",
  "{2:O942BANKDEFFXXXX00000000002101011200N}",
  "{4:",
  ":20:INT-0001",
  ":25:DE89370400440532013000",
  ":28C:00002/001",
  ":13D:2101011200+0100",
  ":34F:EUR5000,00",
  ":61:210101C1000,00NTRFPENDING//REF001",
  ":34F:EUR6000,00",
  "-}",
].join("\n");

describe("detectMt94xType", () => {
  it("reads the block 2 message type", () => {
    expect(detectMt94xType(MT940)).toBe("MT940");
    expect(detectMt94xType(MT942)).toBe("MT942");
  });

  it("falls back to the balance tags when there is no block 2", () => {
    expect(detectMt94xType(":60F:C210101EUR1000,00")).toBe("MT940");
    expect(detectMt94xType(":34F:EUR1000,00")).toBe("MT942");
  });
});

describe("parseMt94x — MT940", () => {
  it("extracts header, balances and statement lines", () => {
    const result = parseMt94x(MT940);

    expect(result.valid).toBe(true);
    expect(result.messageType).toBe("MT940");

    const statement = result.statement!;
    expect(statement.reference).toBe("STMT-0001");
    expect(statement.account).toBe("DE89370400440532013000");
    expect(statement.statementNumber).toBe("00001");
    expect(statement.sequenceNumber).toBe("001");

    expect(statement.openingBalance).toMatchObject({
      kind: "OPENING",
      creditDebit: "CRDT",
      currency: "EUR",
      amount: "1000.00",
      date: "2021-01-01",
    });
    expect(statement.closingBalance).toMatchObject({
      kind: "CLOSING",
      currency: "EUR",
      amount: "1100.00",
    });

    expect(statement.lines).toHaveLength(2);
    expect(statement.lines[0]).toMatchObject({
      valueDate: "2021-01-02",
      entryDate: "2021-01-02",
      creditDebit: "CRDT",
      amount: "150.00",
      reference: "NTRFNONREF",
      bankReference: "BANKREF001",
      narrative: "INVOICE 4451",
    });
    expect(statement.lines[1]).toMatchObject({
      valueDate: "2021-01-03",
      entryDate: null,
      creditDebit: "DBIT",
      amount: "50.00",
      reference: "NTRFDEBITREF",
      bankReference: "BANKREF002",
    });
  });

  it("reports a missing :20: as an error", () => {
    const result = parseMt94x([":25:ACC", ":28C:1/1", ":60F:C210101EUR1,00", ":62F:C210101EUR1,00"].join("\n"), {
      messageType: "MT940",
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "MISSING_REFERENCE")).toBe(true);
  });
});

describe("parseMt94x — MT942", () => {
  it("uses :34F: balances and reads the date/time indication", () => {
    const result = parseMt94x(MT942);

    expect(result.valid).toBe(true);
    expect(result.messageType).toBe("MT942");

    const statement = result.statement!;
    expect(statement.dateTimeIndication).toBe("2101011200+0100");
    expect(statement.openingBalance).toMatchObject({ kind: "INTERIM_OPENING", currency: "EUR", amount: "5000.00" });
    expect(statement.closingBalance).toMatchObject({ kind: "INTERIM_CLOSING", currency: "EUR", amount: "6000.00" });
    expect(statement.lines).toHaveLength(1);
    expect(statement.lines[0].creditDebit).toBe("CRDT");
  });
});

describe("parseStatementLine", () => {
  it("captures the optional funds code when three letters precede the amount", () => {
    const line = parseStatementLine("210105CEUR200,00NTRFREF//BR", null);
    expect(line).toMatchObject({
      valueDate: "2021-01-05",
      creditDebit: "CRDT",
      fundsCode: "EUR",
      amount: "200.00",
      reference: "NTRFREF",
      bankReference: "BR",
    });
  });

  it("returns null for a value that is not a statement line", () => {
    expect(parseStatementLine("NOT-A-LINE", null)).toBeNull();
  });
});
