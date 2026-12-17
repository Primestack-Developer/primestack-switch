import { randomUUID } from "crypto";
import type { BhbTransferInput, BhbParty } from "./bhb.types.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function swiftDate(iso: string): string {
  // 2026-12-15 → 261215
  const [y, m, d] = iso.split("-");
  return `${y.slice(2)}${m}${d}`;
}

function swiftAmount(amount: string): string {
  const [w, f = ""] = amount.split(".");
  return `${w},${f.padEnd(2, "0").slice(0, 2)}`;
}

function bic11(bic: string | undefined, fallback = "AAAAUSXXXXXX"): string {
  if (!bic) return fallback;
  return bic.length === 8 ? `${bic}XXX` : bic.slice(0, 11);
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function isoAmount(amount: string): string {
  const [w, f = ""] = amount.split(".");
  return `${w}.${f.padEnd(2, "0").slice(0, 2)}`;
}

function uetr(input: BhbTransferInput): string {
  return input.uetr ?? randomUUID();
}

function acctOrIban(p: BhbParty): string {
  return p.iban ?? p.account ?? "";
}

// ── SAMPLE 0 — MT103STP CSV ───────────────────────────────────────────────────

export function buildCsv(t: BhbTransferInput): string {
  const headers = [
    "TRN","ValueDate","Currency","Amount","ChargeBearer",
    "OrderingCustomerName","OrderingCustomerAccount","OrderingCustomerBIC",
    "BeneficiaryName","BeneficiaryAccount","BeneficiaryBIC",
    "IntermediaryBIC","ReceivingBankBIC","RemittanceInfo","BankOpCode",
  ];
  const row = [
    t.reference,
    t.valueDate,
    t.currency,
    t.amount,
    t.chargeBearer,
    t.orderingCustomer.name,
    acctOrIban(t.orderingCustomer),
    t.orderingCustomer.bic ?? "",
    t.beneficiary.name,
    acctOrIban(t.beneficiary),
    t.beneficiary.bic ?? "",
    t.intermediaryBank?.bic ?? "",
    t.creditorAgent?.bic ?? t.receiverBic ?? "",
    t.remittanceInfo ?? "",
    t.bankOperationCode,
  ];
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return [headers.map(escape).join(","), row.map(escape).join(",")].join("\r\n");
}

// ── KTT HELPERS ──────────────────────────────────────────────────────────────

function kttHeader(msgType: string, t: BhbTransferInput): string {
  const now = new Date();
  void now; // timestamp available for future use
  return [
    `{1:F01${bic11(t.senderBic).padEnd(12, "X")}}`,
    `{2:I${msgType}${bic11(t.receiverBic).padEnd(12, "X")}N}`,
    `{3:{108:${t.reference.slice(0, 16)}}}`,
  ].join("");
}

// ── KTT 199 — Pre-advise ─────────────────────────────────────────────────────

export function buildKtt199(t: BhbTransferInput): string {
  return [
    kttHeader("199", t),
    "{4:",
    `:20:${t.reference}`,
    `:23B:${t.bankOperationCode}`,
    `:32A:${swiftDate(t.valueDate)}${t.currency}${swiftAmount(t.amount)}`,
    `:50K:/${acctOrIban(t.orderingCustomer)}`,
    t.orderingCustomer.name,
    t.orderingCustomer.address ?? "",
    `:59:/${acctOrIban(t.beneficiary)}`,
    t.beneficiary.name,
    t.beneficiary.address ?? "",
    `:71A:${t.chargeBearer}`,
    `:79:PRE-ADVISE OF FUNDS TRANSFER`,
    t.remittanceInfo ? `:70:${t.remittanceInfo}` : "",
    "-}",
  ].filter((l) => l !== "").join("\r\n");
}

// ── KTT 103 — Cash Transfer ───────────────────────────────────────────────────

export function buildKtt103(t: BhbTransferInput): string {
  const lines = [
    kttHeader("103", t),
    "{4:",
    `:20:${t.reference}`,
    `:23B:${t.bankOperationCode}`,
    `:32A:${swiftDate(t.valueDate)}${t.currency}${swiftAmount(t.amount)}`,
    `:50K:/${acctOrIban(t.orderingCustomer)}`,
    t.orderingCustomer.name,
    t.orderingCustomer.address ?? "",
  ];
  if (t.intermediaryBank?.bic) {
    lines.push(`:56A:${bic11(t.intermediaryBank.bic)}`);
  }
  if (t.creditorAgent?.bic) {
    lines.push(`:57A:${bic11(t.creditorAgent.bic)}`);
  }
  lines.push(
    `:59:/${acctOrIban(t.beneficiary)}`,
    t.beneficiary.name,
    t.beneficiary.address ?? "",
    `:70:${t.remittanceInfo ?? t.reference}`,
    `:71A:${t.chargeBearer}`,
    "-}",
  );
  return lines.filter((l) => l !== "").join("\r\n");
}

// ── KTT 202 — Settlement Instruction ─────────────────────────────────────────

export function buildKtt202(t: BhbTransferInput): string {
  const lines = [
    kttHeader("202", t),
    "{4:",
    `:20:${t.reference}`,
    `:21:${t.relatedReference ?? t.reference}`,
    `:32A:${swiftDate(t.valueDate)}${t.currency}${swiftAmount(t.amount)}`,
    `:53B:/${acctOrIban(t.orderingCustomer)}`,
  ];
  if (t.intermediaryBank?.bic) {
    lines.push(`:56A:${bic11(t.intermediaryBank.bic)}`);
  }
  lines.push(
    `:58A:/${acctOrIban(t.beneficiary)}`,
    bic11(t.beneficiary.bic ?? t.receiverBic),
    `:72:/BNF/${t.beneficiary.name}`,
    "-}",
  );
  return lines.filter((l) => l !== "").join("\r\n");
}

// ── KTT 940 — Account Statement ──────────────────────────────────────────────

export function buildKtt940(t: BhbTransferInput): string {
  const now = new Date();
  const stmtDate = swiftDate(now.toISOString().split("T")[0]);
  return [
    kttHeader("940", t),
    "{4:",
    `:20:${t.reference}`,
    `:25:/${acctOrIban(t.orderingCustomer)}`,
    `:28C:00001/001`,
    `:60F:C${stmtDate}${t.currency}${swiftAmount(t.amount)}`,
    `:61:${stmtDate}${stmtDate}C${swiftAmount(t.amount)}NTRF${t.reference}`,
    `:86:${t.remittanceInfo ?? "FUNDS TRANSFER"}`,
    `:62F:C${stmtDate}${t.currency}${swiftAmount(t.amount)}`,
    "-}",
  ].join("\r\n");
}

// ── SAMPLE A — MT103STP JSON ──────────────────────────────────────────────────

export function buildJsonA(t: BhbTransferInput): object {
  return {
    messageType: "MT103STP",
    transactionReferenceNumber: t.reference,
    bankOperationCode: t.bankOperationCode,
    valueDate: t.valueDate,
    currency: t.currency,
    amount: t.amount,
    chargeBearer: t.chargeBearer,
    orderingCustomer: {
      account: acctOrIban(t.orderingCustomer),
      name:    t.orderingCustomer.name,
      address: t.orderingCustomer.address,
    },
    beneficiary: {
      account: acctOrIban(t.beneficiary),
      name:    t.beneficiary.name,
      address: t.beneficiary.address,
    },
    remittanceInformation: t.remittanceInfo ?? null,
    senderBIC:   t.senderBic ?? null,
    receiverBIC: t.receiverBic ?? null,
  };
}

// ── SAMPLE B — MT103STP JSON-RPC 2.0 ─────────────────────────────────────────

export function buildJsonB(t: BhbTransferInput): object {
  return {
    jsonrpc: "2.0",
    method:  "mt103stp.transfer",
    id:      t.reference,
    params:  buildJsonA(t),
  };
}

// ── SAMPLE C — MT103STP + Beneficiary Info (56A/57) JSON ─────────────────────

export function buildJsonC(t: BhbTransferInput): object {
  return {
    ...buildJsonA(t),
    intermediaryBank: t.intermediaryBank
      ? { bic: t.intermediaryBank.bic, name: t.intermediaryBank.name }
      : null,
    creditorAgent: t.creditorAgent
      ? { bic: t.creditorAgent.bic, name: t.creditorAgent.name, account: t.creditorAgent.account }
      : null,
    beneficiary: {
      account: acctOrIban(t.beneficiary),
      iban:    t.beneficiary.iban ?? null,
      name:    t.beneficiary.name,
      address: t.beneficiary.address ?? null,
      city:    t.beneficiary.city ?? null,
      country: t.beneficiary.country ?? null,
      bic:     t.beneficiary.bic ?? null,
    },
  };
}

// ── SAMPLE D — MT103STP + Beneficiary Info JSON-RPC 2.0 ──────────────────────

export function buildJsonD(t: BhbTransferInput): object {
  return {
    jsonrpc: "2.0",
    method:  "mt103stp.creditTransfer",
    id:      t.reference,
    params:  buildJsonC(t),
  };
}

// ── SAMPLE E — Basic pacs.008 JSON ───────────────────────────────────────────

export function buildJsonE(t: BhbTransferInput): object {
  return {
    FIToFICustomerCreditTransfer: {
      GrpHdr: {
        MsgId:    t.reference,
        CreDtTm:  new Date().toISOString(),
        NbOfTxs:  "1",
        SttlmInf: { SttlmMtd: "CLRG" },
      },
      CdtTrfTxInf: {
        PmtId: {
          EndToEndId: t.relatedReference ?? t.reference,
          UETR:       uetr(t),
        },
        IntrBkSttlmAmt: {
          Ccy: t.currency,
          "#text": isoAmount(t.amount),
        },
        IntrBkSttlmDt: t.valueDate,
        ChrgBr: t.chargeBearer,
        Dbtr: {
          Nm:  t.orderingCustomer.name,
          PstlAdr: t.orderingCustomer.address
            ? { AdrLine: t.orderingCustomer.address }
            : undefined,
        },
        DbtrAcct: { Id: { IBAN: t.orderingCustomer.iban ?? t.orderingCustomer.account } },
        DbtrAgt:  { FinInstnId: { BICFI: t.senderBic ?? "AAAAUSXXXXX" } },
        CdtrAgt:  { FinInstnId: { BICFI: t.creditorAgent?.bic ?? t.receiverBic ?? "BBBBUSY0XXX" } },
        Cdtr: {
          Nm:  t.beneficiary.name,
          PstlAdr: t.beneficiary.address
            ? { AdrLine: t.beneficiary.address }
            : undefined,
          CtryOfRes: t.beneficiary.country,
        },
        CdtrAcct: { Id: { IBAN: t.beneficiary.iban ?? t.beneficiary.account } },
        RmtInf:   t.remittanceInfo ? { Ustrd: t.remittanceInfo } : undefined,
        Purp:     t.purposeCode ? { Cd: t.purposeCode } : undefined,
      },
    },
  };
}

// ── SAMPLE F — pacs.008.001.09 + CBPR BAH JSON ───────────────────────────────

export function buildJsonF(t: BhbTransferInput): object {
  const msgId = t.reference;
  const creDtTm = new Date().toISOString();
  return {
    AppHdr: {
      Fr:   { FIId: { FinInstnId: { BICFI: bic11(t.senderBic) } } },
      To:   { FIId: { FinInstnId: { BICFI: bic11(t.receiverBic) } } },
      BizMsgIdr: msgId,
      MsgDefIdr: "pacs.008.001.09",
      CreDt:     creDtTm,
      BizSvc:    "swift.cbprplus.02",
    },
    Document: {
      "@xmlns": "urn:iso:std:iso:20022:tech:xsd:pacs.008.001.09",
      FIToFICstmrCdtTrf: {
        GrpHdr: {
          MsgId:    msgId,
          CreDtTm:  creDtTm,
          NbOfTxs:  "1",
          TtlIntrBkSttlmAmt: { Ccy: t.currency, "#text": isoAmount(t.amount) },
          SttlmInf: { SttlmMtd: "CLRG" },
        },
        CdtTrfTxInf: {
          PmtId: {
            InstrId:    t.reference,
            EndToEndId: t.relatedReference ?? t.reference,
            TxId:       t.reference,
            UETR:       uetr(t),
          },
          PmtTpInf: t.purposeCode
            ? { Purp: { Cd: t.purposeCode } }
            : undefined,
          IntrBkSttlmAmt: { Ccy: t.currency, "#text": isoAmount(t.amount) },
          IntrBkSttlmDt:  t.valueDate,
          ChrgBr: t.chargeBearer,
          Dbtr:   { Nm: t.orderingCustomer.name },
          DbtrAcct: { Id: { IBAN: t.orderingCustomer.iban ?? t.orderingCustomer.account } },
          DbtrAgt:  { FinInstnId: { BICFI: bic11(t.senderBic) } },
          CdtrAgt:  { FinInstnId: { BICFI: bic11(t.creditorAgent?.bic ?? t.receiverBic) } },
          Cdtr:    { Nm: t.beneficiary.name, CtryOfRes: t.beneficiary.country },
          CdtrAcct: { Id: { IBAN: t.beneficiary.iban ?? t.beneficiary.account } },
          RmtInf:   t.remittanceInfo ? { Ustrd: t.remittanceInfo } : undefined,
        },
      },
    },
  };
}

// ── XML HELPERS ───────────────────────────────────────────────────────────────

function xmlParty(tag: string, p: BhbParty): string {
  return [
    `    <${tag}>`,
    `      <Nm>${escapeXml(p.name)}</Nm>`,
    p.address ? `      <PstlAdr><AdrLine>${escapeXml(p.address)}</AdrLine>${p.country ? `<Ctry>${p.country}</Ctry>` : ""}</PstlAdr>` : "",
    `    </${tag}>`,
  ].filter((l) => l !== "").join("\n");
}

function xmlAcct(tag: string, p: BhbParty): string {
  const id = p.iban ? `<IBAN>${escapeXml(p.iban)}</IBAN>` : `<Othr><Id>${escapeXml(p.account ?? "UNKNOWN")}</Id></Othr>`;
  return `    <${tag}><Id>${id}</Id></${tag}>`;
}

function xmlAgent(tag: string, bic: string | undefined, name?: string): string {
  if (!bic && !name) return "";
  return [
    `    <${tag}>`,
    `      <FinInstnId>`,
    bic ? `        <BICFI>${escapeXml(bic11(bic))}</BICFI>` : "",
    name ? `        <Nm>${escapeXml(name)}</Nm>` : "",
    `      </FinInstnId>`,
    `    </${tag}>`,
  ].filter((l) => l !== "").join("\n");
}

// ── SAMPLE 1 — pacs.008.001.08 XML ───────────────────────────────────────────

export function buildXml1(t: BhbTransferInput): string {
  const id = t.reference;
  const dt = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pacs.008.001.08"
          xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <FIToFICstmrCdtTrf>
    <GrpHdr>
      <MsgId>${escapeXml(id)}</MsgId>
      <CreDtTm>${dt}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <SttlmInf>
        <SttlmMtd>CLRG</SttlmMtd>
      </SttlmInf>
    </GrpHdr>
    <CdtTrfTxInf>
      <PmtId>
        <InstrId>${escapeXml(id)}</InstrId>
        <EndToEndId>${escapeXml(t.relatedReference ?? id)}</EndToEndId>
        <TxId>${escapeXml(id)}</TxId>
        <UETR>${uetr(t)}</UETR>
      </PmtId>
      <IntrBkSttlmAmt Ccy="${t.currency}">${isoAmount(t.amount)}</IntrBkSttlmAmt>
      <IntrBkSttlmDt>${t.valueDate}</IntrBkSttlmDt>
      <ChrgBr>${t.chargeBearer}</ChrgBr>
${xmlAgent("DbtrAgt", t.senderBic)}
${xmlAgent("CdtrAgt", t.creditorAgent?.bic ?? t.receiverBic)}
${xmlParty("Dbtr", t.orderingCustomer)}
${xmlAcct("DbtrAcct", t.orderingCustomer)}
${xmlParty("Cdtr", t.beneficiary)}
${xmlAcct("CdtrAcct", t.beneficiary)}
${t.remittanceInfo ? `      <RmtInf><Ustrd>${escapeXml(t.remittanceInfo)}</Ustrd></RmtInf>` : ""}
    </CdtTrfTxInf>
  </FIToFICstmrCdtTrf>
</Document>`;
}

// ── SAMPLE 2 — pacs.008.001.08 non-SWIFT FI ID ───────────────────────────────

export function buildXml2(t: BhbTransferInput): string {
  const id = t.reference;
  const dt = new Date().toISOString();
  const lei = t.orderingCustomer.lei ?? "LEIXXXXXXXXXXXXXXXXX";
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pacs.008.001.08"
          xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <FIToFICstmrCdtTrf>
    <GrpHdr>
      <MsgId>${escapeXml(id)}</MsgId>
      <CreDtTm>${dt}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <SttlmInf>
        <SttlmMtd>CLRG</SttlmMtd>
      </SttlmInf>
    </GrpHdr>
    <CdtTrfTxInf>
      <PmtId>
        <InstrId>${escapeXml(id)}</InstrId>
        <EndToEndId>${escapeXml(t.relatedReference ?? id)}</EndToEndId>
        <UETR>${uetr(t)}</UETR>
      </PmtId>
      <IntrBkSttlmAmt Ccy="${t.currency}">${isoAmount(t.amount)}</IntrBkSttlmAmt>
      <IntrBkSttlmDt>${t.valueDate}</IntrBkSttlmDt>
      <ChrgBr>${t.chargeBearer}</ChrgBr>
      <DbtrAgt>
        <FinInstnId>
          <Othr><Id>${escapeXml(lei)}</Id><SchmeNm><Cd>LEI</Cd></SchmeNm></Othr>
        </FinInstnId>
      </DbtrAgt>
${xmlAgent("CdtrAgt", t.creditorAgent?.bic ?? t.receiverBic, t.creditorAgent?.name)}
${xmlParty("Dbtr", t.orderingCustomer)}
${xmlAcct("DbtrAcct", t.orderingCustomer)}
${xmlParty("Cdtr", t.beneficiary)}
${xmlAcct("CdtrAcct", t.beneficiary)}
${t.remittanceInfo ? `      <RmtInf><Ustrd>${escapeXml(t.remittanceInfo)}</Ustrd></RmtInf>` : ""}
    </CdtTrfTxInf>
  </FIToFICstmrCdtTrf>
</Document>`;
}

// ── SAMPLE 3 — pacs.008.001.08 + AppHdr + UETR + non-SWIFT FI ID ─────────────

export function buildXml3(t: BhbTransferInput): string {
  const id = t.reference;
  const dt = new Date().toISOString();
  const txUetr = uetr(t);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Envelope xmlns="urn:swift:xsd:envelope"
          xmlns:AppHdr="urn:iso:std:iso:20022:tech:xsd:head.001.001.03"
          xmlns:Doc="urn:iso:std:iso:20022:tech:xsd:pacs.008.001.08">
  <AppHdr:AppHdr>
    <AppHdr:Fr><AppHdr:FIId><AppHdr:FinInstnId><AppHdr:BICFI>${escapeXml(bic11(t.senderBic))}</AppHdr:BICFI></AppHdr:FinInstnId></AppHdr:FIId></AppHdr:Fr>
    <AppHdr:To><AppHdr:FIId><AppHdr:FinInstnId><AppHdr:BICFI>${escapeXml(bic11(t.receiverBic))}</AppHdr:BICFI></AppHdr:FinInstnId></AppHdr:FIId></AppHdr:To>
    <AppHdr:BizMsgIdr>${escapeXml(id)}</AppHdr:BizMsgIdr>
    <AppHdr:MsgDefIdr>pacs.008.001.08</AppHdr:MsgDefIdr>
    <AppHdr:CreDt>${dt}</AppHdr:CreDt>
    ${t.contractRef ? `<AppHdr:Rltd><AppHdr:Ref>${escapeXml(t.contractRef)}</AppHdr:Ref></AppHdr:Rltd>` : ""}
  </AppHdr:AppHdr>
  <Doc:Document>
    <Doc:FIToFICstmrCdtTrf>
      <Doc:GrpHdr>
        <Doc:MsgId>${escapeXml(id)}</Doc:MsgId>
        <Doc:CreDtTm>${dt}</Doc:CreDtTm>
        <Doc:NbOfTxs>1</Doc:NbOfTxs>
        <Doc:SttlmInf><Doc:SttlmMtd>CLRG</Doc:SttlmMtd></Doc:SttlmInf>
      </Doc:GrpHdr>
      <Doc:CdtTrfTxInf>
        <Doc:PmtId>
          <Doc:InstrId>${escapeXml(id)}</Doc:InstrId>
          <Doc:EndToEndId>${escapeXml(t.relatedReference ?? id)}</Doc:EndToEndId>
          <Doc:TxId>${escapeXml(id)}</Doc:TxId>
          <Doc:UETR>${txUetr}</Doc:UETR>
        </Doc:PmtId>
        <Doc:IntrBkSttlmAmt Ccy="${t.currency}">${isoAmount(t.amount)}</Doc:IntrBkSttlmAmt>
        <Doc:IntrBkSttlmDt>${t.valueDate}</Doc:IntrBkSttlmDt>
        <Doc:ChrgBr>${t.chargeBearer}</Doc:ChrgBr>
        <Doc:DbtrAgt><Doc:FinInstnId>
          <Doc:Othr><Doc:Id>${t.orderingCustomer.lei ?? "NONSWIFTID"}</Doc:Id><Doc:SchmeNm><Doc:Cd>LEI</Doc:Cd></Doc:SchmeNm></Doc:Othr>
        </Doc:FinInstnId></Doc:DbtrAgt>
        <Doc:CdtrAgt><Doc:FinInstnId>
          <Doc:BICFI>${escapeXml(bic11(t.creditorAgent?.bic ?? t.receiverBic))}</Doc:BICFI>
        </Doc:FinInstnId></Doc:CdtrAgt>
        <Doc:Dbtr><Doc:Nm>${escapeXml(t.orderingCustomer.name)}</Doc:Nm></Doc:Dbtr>
        <Doc:DbtrAcct><Doc:Id><Doc:IBAN>${escapeXml(t.orderingCustomer.iban ?? t.orderingCustomer.account ?? "")}</Doc:IBAN></Doc:Id></Doc:DbtrAcct>
        <Doc:Cdtr><Doc:Nm>${escapeXml(t.beneficiary.name)}</Doc:Nm></Doc:Cdtr>
        <Doc:CdtrAcct><Doc:Id><Doc:IBAN>${escapeXml(t.beneficiary.iban ?? t.beneficiary.account ?? "")}</Doc:IBAN></Doc:Id></Doc:CdtrAcct>
        ${t.remittanceInfo ? `<Doc:RmtInf><Doc:Ustrd>${escapeXml(t.remittanceInfo)}</Doc:Ustrd></Doc:RmtInf>` : ""}
      </Doc:CdtTrfTxInf>
    </Doc:FIToFICstmrCdtTrf>
  </Doc:Document>
</Envelope>`;
}

// ── SAMPLE 4 — pacs.008.001.10 XML ───────────────────────────────────────────

export function buildXml4(t: BhbTransferInput): string {
  const id = t.reference;
  const dt = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pacs.008.001.10"
          xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <FIToFICstmrCdtTrf>
    <GrpHdr>
      <MsgId>${escapeXml(id)}</MsgId>
      <CreDtTm>${dt}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <TtlIntrBkSttlmAmt Ccy="${t.currency}">${isoAmount(t.amount)}</TtlIntrBkSttlmAmt>
      <SttlmInf>
        <SttlmMtd>CLRG</SttlmMtd>
      </SttlmInf>
    </GrpHdr>
    <CdtTrfTxInf>
      <PmtId>
        <InstrId>${escapeXml(id)}</InstrId>
        <EndToEndId>${escapeXml(t.relatedReference ?? id)}</EndToEndId>
        <TxId>${escapeXml(id)}</TxId>
        <UETR>${uetr(t)}</UETR>
      </PmtId>
      <PmtTpInf>
        <SvcLvl><Cd>SEPA</Cd></SvcLvl>
        <LclInstrm><Cd>INST</Cd></LclInstrm>
        <CtgyPurp><Cd>${t.purposeCode ?? "BEXP"}</Cd></CtgyPurp>
      </PmtTpInf>
      <IntrBkSttlmAmt Ccy="${t.currency}">${isoAmount(t.amount)}</IntrBkSttlmAmt>
      <IntrBkSttlmDt>${t.valueDate}</IntrBkSttlmDt>
      <ChrgBr>${t.chargeBearer}</ChrgBr>
${xmlAgent("DbtrAgt", t.senderBic)}
${xmlAgent("CdtrAgt", t.creditorAgent?.bic ?? t.receiverBic)}
      <Dbtr>
        <Nm>${escapeXml(t.orderingCustomer.name)}</Nm>
        ${t.orderingCustomer.country ? `<CtryOfRes>${t.orderingCustomer.country}</CtryOfRes>` : ""}
      </Dbtr>
${xmlAcct("DbtrAcct", t.orderingCustomer)}
      <Cdtr>
        <Nm>${escapeXml(t.beneficiary.name)}</Nm>
        ${t.beneficiary.country ? `<CtryOfRes>${t.beneficiary.country}</CtryOfRes>` : ""}
      </Cdtr>
${xmlAcct("CdtrAcct", t.beneficiary)}
${t.remittanceInfo ? `      <RmtInf><Ustrd>${escapeXml(t.remittanceInfo)}</Ustrd></RmtInf>` : ""}
    </CdtTrfTxInf>
  </FIToFICstmrCdtTrf>
</Document>`;
}
