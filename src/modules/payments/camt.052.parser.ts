/**
 * ISO 20022 camt.052 — Bank to Customer Account Report parser.
 *
 * A camt.052 reports the balances and booked/pending entries of one or more
 * accounts, intraday. It is the pull-side counterpart to camt.054: where
 * camt.054 notifies a single credit, camt.052 carries the account's balance
 * codes (OPBD/CLBD/ITBD/CLAV/…) plus the entry list.
 *
 *   :60F:-equivalent codes — OPBD opening, CLBD closing, ITBD interim,
 *   ITAV interim available, CLAV closing available, FWAV forward available.
 *
 * Parsing is intentionally regex-based and namespace-agnostic (the ISO default
 * namespace is not assumed) so the same code reads camt.052.001.02 → .08.
 */

export interface Camt052Issue {
  code: string;
  message: string;
}

export interface Camt052Account {
  /** IBAN when present, otherwise the proprietary/other identifier. */
  id: string | null;
  iban: string | null;
  otherId: string | null;
  currency: string | null;
}

export interface Camt052Balance {
  /** ISO balance code, e.g. OPBD, CLBD, ITBD, ITAV, CLAV, FWAV. */
  code: string;
  creditDebit: "CRDT" | "DBIT";
  currency: string;
  /** Normalised decimal string. */
  amount: string;
  date: string | null;
}

export interface Camt052Entry {
  amount: string;
  currency: string;
  creditDebit: "CRDT" | "DBIT";
  reversal: boolean;
  status: string | null;
  bookingDate: string | null;
  valueDate: string | null;
  endToEndId: string | null;
  reference: string | null;
  debtorName: string | null;
  creditorName: string | null;
}

export interface Camt052Report {
  messageId: string | null;
  createdDateTime: string | null;
  reportId: string | null;
  /** Every account referenced by the report. */
  accounts: Camt052Account[];
  /** The first account — the one the balances/entries belong to. */
  reportAccount: Camt052Account | null;
  balances: Camt052Balance[];
  entries: Camt052Entry[];
}

export interface Camt052ParseResult {
  report: Camt052Report | null;
  valid: boolean;
  errors: Camt052Issue[];
  warnings: Camt052Issue[];
}

/** Balance codes in descending order of "what a treasury operator means by available". */
const AVAILABLE_PREFERENCE = ["CLAV", "ITAV", "FWAV", "CLBD", "ITBD", "OPBD"];

function first(xml: string, pattern: RegExp): string | null {
  const match = pattern.exec(xml);
  return match ? match[1].trim() : null;
}

function matchAll(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g");
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) out.push(match[1]);
  return out;
}

/** Read a `Dt`/`DtTm` element nested inside a wrapper such as BookgDt / ValDt / Dt. */
function nestedDate(block: string, wrapper: string): string | null {
  const re = new RegExp(`<${wrapper}(?:\\s[^>]*)?>[\\s\\S]*?<(?:Dt|DtTm)>([\\s\\S]*?)</(?:Dt|DtTm)>`);
  const value = first(block, re);
  return value ? value.split("T")[0] : null;
}

function normalizeAmount(raw: string): string {
  return raw.replace(/\s+/g, "").replace(",", ".");
}

function parseAccount(block: string): Camt052Account {
  const iban = first(block, /<IBAN>([\s\S]*?)<\/IBAN>/);
  const otherId = first(block, /<Othr>[\s\S]*?<Id>([\s\S]*?)<\/Id>/);
  const currency = first(block, /<Ccy>([A-Z]{3})<\/Ccy>/);
  return { id: iban ?? otherId, iban, otherId, currency };
}

function parseBalance(block: string): Camt052Balance | null {
  const code = first(block, /<Cd>([A-Z]{2,4})<\/Cd>/) ?? first(block, /<Prtry>([\s\S]*?)<\/Prtry>/);
  const amtMatch = /<Amt[^>]*Ccy="([A-Z]{3})"[^>]*>([\d.,]+)<\/Amt>/.exec(block);
  const creditDebit = (first(block, /<CdtDbtInd>(CRDT|DBIT)<\/CdtDbtInd>/) ?? "CRDT") as "CRDT" | "DBIT";
  if (!amtMatch) return null;
  return {
    code: code ?? "INFO",
    creditDebit,
    currency: amtMatch[1],
    amount: normalizeAmount(amtMatch[2]),
    date: nestedDate(block, "Dt"),
  };
}

function parseEntry(block: string): Camt052Entry | null {
  const amtMatch = /<Amt[^>]*Ccy="([A-Z]{3})"[^>]*>([\d.,]+)<\/Amt>/.exec(block);
  if (!amtMatch) return null;
  const creditDebit = (first(block, /<CdtDbtInd>(CRDT|DBIT)<\/CdtDbtInd>/) ?? "CRDT") as "CRDT" | "DBIT";
  const reversalRaw = first(block, /<RvslInd>(true|false)<\/RvslInd>/);
  return {
    amount: normalizeAmount(amtMatch[2]),
    currency: amtMatch[1],
    creditDebit,
    reversal: reversalRaw === "true",
    status: first(block, /<Sts>([A-Z]{4})<\/Sts>/),
    bookingDate: nestedDate(block, "BookgDt"),
    valueDate: nestedDate(block, "ValDt"),
    endToEndId: first(block, /<EndToEndId>([\s\S]*?)<\/EndToEndId>/),
    reference:
      first(block, /<Ustrd>([\s\S]*?)<\/Ustrd>/) ?? first(block, /<AcctSvcrRef>([\s\S]*?)<\/AcctSvcrRef>/),
    debtorName: first(block, /<Dbtr>[\s\S]*?<Nm>([\s\S]*?)<\/Nm>/),
    creditorName: first(block, /<Cdtr>[\s\S]*?<Nm>([\s\S]*?)<\/Nm>/),
  };
}

export function isCamt052(xml: string): boolean {
  return xml.includes("BkToCstmrAcctRpt") || xml.includes("camt.052");
}

/** Parse a camt.052 document. */
export function parseCamt052(xml: string): Camt052ParseResult {
  const errors: Camt052Issue[] = [];
  const warnings: Camt052Issue[] = [];

  if (typeof xml !== "string" || xml.trim() === "") {
    errors.push({ code: "EMPTY_DOCUMENT", message: "document is required" });
    return { report: null, valid: false, errors, warnings };
  }
  if (!isCamt052(xml)) {
    errors.push({
      code: "NOT_CAMT052",
      message: "document does not look like a camt.052 (no BkToCstmrAcctRpt / camt.052 marker)",
    });
    return { report: null, valid: false, errors, warnings };
  }

  const accounts = matchAll(xml, "Acct").map(parseAccount);
  const balances = matchAll(xml, "Bal")
    .map(parseBalance)
    .filter((balance): balance is Camt052Balance => balance !== null);
  const entries = matchAll(xml, "Ntry")
    .map(parseEntry)
    .filter((entry): entry is Camt052Entry => entry !== null);

  if (accounts.length === 0) {
    warnings.push({ code: "NO_ACCOUNT", message: "camt.052 contains no <Acct> block" });
  }
  if (balances.length === 0) {
    warnings.push({ code: "NO_BALANCE", message: "camt.052 contains no <Bal> block" });
  }

  const report: Camt052Report = {
    messageId: first(xml, /<MsgId>([\s\S]*?)<\/MsgId>/),
    createdDateTime: first(xml, /<CreDtTm>([\s\S]*?)<\/CreDtTm>/),
    reportId: first(xml, /<Rpt>[\s\S]*?<Id>([\s\S]*?)<\/Id>/),
    accounts,
    reportAccount: accounts[0] ?? null,
    balances,
    entries,
  };

  return { report, valid: errors.length === 0, errors, warnings };
}

/**
 * Pick the balance a treasury operator reads as "the available balance":
 * CLAV → ITAV → FWAV → CLBD → ITBD → OPBD, falling back to the last balance.
 */
export function closingAvailableBalance(report: Camt052Report): Camt052Balance | null {
  for (const code of AVAILABLE_PREFERENCE) {
    const match = report.balances.find((balance) => balance.code === code);
    if (match) return match;
  }
  return report.balances[report.balances.length - 1] ?? null;
}
