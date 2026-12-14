import { describe, expect, it } from "vitest";
import { closingAvailableBalance, isCamt052, parseCamt052 } from "./camt.052.parser.js";

/**
 * The document below is synthetic — IBAN, names and references are invented
 * and do not describe any real account, bank or counterparty.
 */

const CAMT052 = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.08">',
  "  <BkToCstmrAcctRpt>",
  "    <GrpHdr><MsgId>MSG-1</MsgId><CreDtTm>2021-01-01T12:00:00Z</CreDtTm></GrpHdr>",
  "    <Rpt>",
  "      <Id>RPT-1</Id>",
  "      <Acct><Id><IBAN>DE89370400440532013000</IBAN></Id><Ccy>EUR</Ccy></Acct>",
  '      <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">1000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2021-01-01</Dt></Dt></Bal>',
  '      <Bal><Tp><CdOrPrtry><Cd>CLAV</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">1150.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2021-01-01</Dt></Dt></Bal>',
  "      <Ntry>",
  '        <Amt Ccy="EUR">150.00</Amt>',
  "        <CdtDbtInd>CRDT</CdtDbtInd>",
  "        <RvslInd>false</RvslInd>",
  "        <Sts>BOOK</Sts>",
  "        <BookgDt><Dt>2021-01-02</Dt></BookgDt>",
  "        <ValDt><Dt>2021-01-02</Dt></ValDt>",
  "        <NtryDtls><TxDtls><Refs><EndToEndId>E2E-1</EndToEndId></Refs><RltdPties><Dbtr><Nm>JOHN DOE</Nm></Dbtr><Cdtr><Nm>ACME LTD</Nm></Cdtr></RltdPties></TxDtls></NtryDtls>",
  "      </Ntry>",
  "    </Rpt>",
  "  </BkToCstmrAcctRpt>",
  "</Document>",
].join("\n");

describe("isCamt052", () => {
  it("recognises a camt.052 and rejects another ISO message", () => {
    expect(isCamt052(CAMT052)).toBe(true);
    expect(isCamt052("<Document><BkToCstmrDbtCdtNtfctn/></Document>")).toBe(false);
  });
});

describe("parseCamt052", () => {
  it("extracts the account, balances and entries", () => {
    const result = parseCamt052(CAMT052);

    expect(result.valid).toBe(true);
    const report = result.report!;
    expect(report.messageId).toBe("MSG-1");
    expect(report.reportId).toBe("RPT-1");
    expect(report.reportAccount).toMatchObject({ iban: "DE89370400440532013000", currency: "EUR" });

    expect(report.balances).toHaveLength(2);
    expect(report.balances[0]).toMatchObject({ code: "OPBD", creditDebit: "CRDT", amount: "1000.00", date: "2021-01-01" });
    expect(report.balances[1]).toMatchObject({ code: "CLAV", amount: "1150.00" });

    expect(report.entries).toHaveLength(1);
    expect(report.entries[0]).toMatchObject({
      amount: "150.00",
      currency: "EUR",
      creditDebit: "CRDT",
      reversal: false,
      status: "BOOK",
      bookingDate: "2021-01-02",
      valueDate: "2021-01-02",
      endToEndId: "E2E-1",
      debtorName: "JOHN DOE",
      creditorName: "ACME LTD",
    });
  });

  it("selects the available balance by preference (CLAV first)", () => {
    const report = parseCamt052(CAMT052).report!;
    expect(closingAvailableBalance(report)).toMatchObject({ code: "CLAV", amount: "1150.00" });
  });

  it("rejects a non-camt.052 document", () => {
    const result = parseCamt052("<Document><FIToFICstmrCdtTrf/></Document>");
    expect(result.valid).toBe(false);
    expect(result.report).toBeNull();
    expect(result.errors[0].code).toBe("NOT_CAMT052");
  });
});
