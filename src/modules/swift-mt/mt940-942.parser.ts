import type { SwiftValidationIssue } from "./swift-mt.types.js";

/**
 * SWIFT MT940 / MT942 statement parser.
 *
 *   MT940 — Customer Statement Message (end-of-day, one per statement period)
 *   MT942 — Interim Transaction Report (intraday, same line format)
 *
 * Unlike MT103/MT202 these are *statements*: a header carries opening/closing
 * balances and the body is a list of `:61:` statement lines, each optionally
 * followed by an `:86:` narrative. Only `:61:` lines with a credit mark are
 * inbound funds; debit lines are recorded but never credited.
 *
 * Field reference (SWIFT):
 *   :20:   transaction reference
 *   :25:   account identification
 *   :28C:  statement number / sequence number
 *   :60F:  opening balance (statement)   :60M: opening balance (interim)
 *   :62F:  closing balance (statement)   :62M: closing balance (interim)
 *   :64:   closing available balance     :65:  forward available balance
 *   :34F:  interim opening/closing balance (MT942)
 *   :13D:  date/time indication (MT942)
 *   :61:   statement line
 *   :86:   information to account owner (narrative for the preceding :61:)
 *
 * Blocks `{1:..} {2:..} {4:..-}` are stripped when present; a bare block-4
 * payload is also accepted.
 */

export type Mt94xMessageType = "MT940" | "MT942";

export type Mt94xBalanceKind =
  | "OPENING"
  | "INTERIM_OPENING"
  | "INTERIM_CLOSING"
  | "CLOSING"
  | "CLOSING_AVAILABLE"
  | "FORWARD_AVAILABLE";

export interface Mt94xBalance {
  kind: Mt94xBalanceKind;
  creditDebit: "CRDT" | "DBIT";
  currency: string;
  /** Normalised decimal string, e.g. "1000.00". */
  amount: string;
  /** ISO date when the tag carries one (:34F: has none). */
  date: string | null;
}

export interface Mt94xStatementLine {
  /** YYMMDD from the line, as ISO. */
  valueDate: string | null;
  /** MMDD entry date from the line, as ISO (year taken from the value date). */
  entryDate: string | null;
  creditDebit: "CRDT" | "DBIT";
  isReversal: boolean;
  /** Optional 3-letter funds code (only present when followed by the amount). */
  fundsCode: string | null;
  /** Normalised decimal string. */
  amount: string;
  /** Account owner reference (text before `//`). */
  reference: string;
  /** Account servicing institution reference (text after `//`). */
  bankReference: string | null;
  /** Narrative from the following `:86:` field, if any. */
  narrative: string | null;
}

export interface Mt94xStatement {
  messageType: Mt94xMessageType;
  reference: string | null;
  account: string | null;
  statementNumber: string | null;
  sequenceNumber: string | null;
  balances: Mt94xBalance[];
  openingBalance: Mt94xBalance | null;
  closingBalance: Mt94xBalance | null;
  dateTimeIndication: string | null;
  lines: Mt94xStatementLine[];
}

export interface Mt94xParseResult {
  messageType: Mt94xMessageType | null;
  statement: Mt94xStatement | null;
  valid: boolean;
  errors: SwiftValidationIssue[];
  warnings: SwiftValidationIssue[];
}

const FIELD_LINE = /^:([0-9]{2}[A-Z]?):(.*)$/;
const BALANCE_WITH_DATE = /^([CD])(\d{6})([A-Z]{3})(\d{1,13},\d{1,2}|\d{1,13})$/;
const BALANCE_INTERIM = /^([A-Z]{3})(\d{1,13},\d{1,2}|\d{1,13})$/;

function issue(tag: string, code: string, message: string): SwiftValidationIssue {
  return { tag, code, message };
}

/** YYMMDD → ISO date, or null when the digits are not a valid date. */
function isoFromYymmdd(raw: string, centuryHint: number | null = null): string | null {
  if (!/^\d{6}$/.test(raw)) return null;
  const yy = Number.parseInt(raw.slice(0, 2), 10);
  const month = Number.parseInt(raw.slice(2, 4), 10);
  const day = Number.parseInt(raw.slice(4, 6), 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const fullYear = centuryHint ? Math.floor(centuryHint / 100) * 100 + yy : yy >= 70 ? 1900 + yy : 2000 + yy;
  return `${fullYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** MMDD → ISO date using the supplied year. */
function isoFromMdd(raw: string, year: number): string | null {
  if (!/^\d{4}$/.test(raw)) return null;
  const month = Number.parseInt(raw.slice(0, 2), 10);
  const day = Number.parseInt(raw.slice(2, 4), 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** "1000,00" → "1000.00". */
function normalizeAmount(raw: string): string {
  const [whole, fraction = ""] = raw.split(",");
  return `${whole}.${fraction.padEnd(2, "0").slice(0, 2)}`;
}

function extractBlock4(raw: string): string {
  const start = raw.indexOf("{4:");
  let body = start >= 0 ? raw.slice(start + 3) : raw;
  const end = body.lastIndexOf("-}");
  if (end >= 0) {
    body = body.slice(0, end);
  } else {
    const brace = body.lastIndexOf("}");
    if (brace >= 0) body = body.slice(0, brace);
  }
  return body.replace(/^[\r\n]+/, "");
}

function parseFields(block4: string): Array<{ tag: string; value: string }> {
  const fields: Array<{ tag: string; value: string }> = [];
  let current: { tag: string; value: string } | null = null;

  for (const rawLine of block4.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const match = FIELD_LINE.exec(line.trim());
    if (match) {
      if (current) fields.push(current);
      current = { tag: match[1], value: match[2] };
    } else if (current && line.trim() !== "") {
      current.value += `\n${line}`;
    }
  }
  if (current) fields.push(current);
  return fields;
}

/** Detect MT940 vs MT942 from the declared block 2 or from the balance tags. */
export function detectMt94xType(raw: string): Mt94xMessageType | null {
  const block2 = /\{2:[IO](\d{3})/.exec(raw);
  if (block2) {
    if (block2[1] === "940") return "MT940";
    if (block2[1] === "942") return "MT942";
  }
  if (raw.includes(":60F:") || raw.includes(":62F:")) return "MT940";
  if (raw.includes(":34F:") || raw.includes(":13D:")) return "MT942";
  return null;
}

function parseBalance(
  value: string,
  kind: Mt94xBalanceKind,
  errors: SwiftValidationIssue[],
): Mt94xBalance | null {
  const trimmed = value.trim();
  const withDate = BALANCE_WITH_DATE.exec(trimmed);
  if (withDate) {
    const date = isoFromYymmdd(withDate[2]);
    if (date === null) {
      errors.push(issue(`:${kind}:`, "INVALID_BALANCE_DATE", `Invalid balance date: ${withDate[2]}`));
      return null;
    }
    return {
      kind,
      creditDebit: withDate[1] === "C" ? "CRDT" : "DBIT",
      currency: withDate[3],
      amount: normalizeAmount(withDate[4]),
      date,
    };
  }

  const interim = BALANCE_INTERIM.exec(trimmed);
  if (interim) {
    return {
      kind,
      creditDebit: "CRDT",
      currency: interim[1],
      amount: normalizeAmount(interim[2]),
      date: null,
    };
  }

  errors.push(issue(`:${kind}:`, "MALFORMED_BALANCE", `Unrecognised balance format: ${trimmed}`));
  return null;
}

/**
 * Parse a `:61:` statement line.
 *
 * The field has no delimiter between the amount, transaction type and
 * reference, so the whole remainder (up to `//`) is captured as the reference
 * rather than guessing where the transaction type ends.
 */
export function parseStatementLine(value: string, narrative: string | null): Mt94xStatementLine | null {
  const s = value.replace(/\n/g, "").trim();
  if (!/^\d{6}/.test(s)) return null;

  let pos = 0;
  const valueDateRaw = s.slice(pos, pos + 6);
  const valueDate = isoFromYymmdd(valueDateRaw);
  pos += 6;

  let entryDate: string | null = null;
  if (/^\d{4}[CDR]/.test(s.slice(pos))) {
    if (valueDate) {
      entryDate = isoFromMdd(s.slice(pos, pos + 4), Number.parseInt(valueDate.slice(0, 4), 10));
      pos += 4;
    }
  }

  const dcMatch = /^(R?)([CD])(R?)/.exec(s.slice(pos));
  if (!dcMatch) return null;
  const creditDebit = dcMatch[2] === "C" ? "CRDT" : "DBIT";
  const isReversal = dcMatch[1] === "R" || dcMatch[3] === "R";
  pos += dcMatch[0].length;

  // Funds code — only when 3 uppercase letters are immediately followed by a digit.
  let fundsCode: string | null = null;
  const fundsMatch = /^([A-Z]{3})(?=\d)/.exec(s.slice(pos));
  if (fundsMatch) {
    fundsCode = fundsMatch[1];
    pos += 3;
  }

  const amountMatch = /^(\d{1,13},\d{1,2}|\d{1,13})/.exec(s.slice(pos));
  if (!amountMatch) return null;
  const amount = normalizeAmount(amountMatch[1]);
  pos += amountMatch[1].length;

  const rest = s.slice(pos);
  const sep = rest.indexOf("//");
  const reference = (sep >= 0 ? rest.slice(0, sep) : rest).trim();
  const bankReference = sep >= 0 ? rest.slice(sep + 2).trim() || null : null;

  return {
    valueDate,
    entryDate,
    creditDebit,
    isReversal,
    fundsCode,
    amount,
    reference,
    bankReference,
    narrative,
  };
}

/** Parse a raw MT940/MT942 statement and validate it. */
export function parseMt94x(
  raw: string,
  options: { messageType?: Mt94xMessageType } = {},
): Mt94xParseResult {
  const errors: SwiftValidationIssue[] = [];
  const warnings: SwiftValidationIssue[] = [];

  if (typeof raw !== "string" || raw.trim() === "") {
    errors.push(issue(":4:", "EMPTY_MESSAGE", "message is required"));
    return { messageType: null, statement: null, valid: false, errors, warnings };
  }

  const messageType = options.messageType ?? detectMt94xType(raw);
  if (!messageType) {
    errors.push(
      issue(":2:", "MISSING_MESSAGE_TYPE", "Could not determine MT940/MT942 — supply messageType or a valid block 2"),
    );
    return { messageType: null, statement: null, valid: false, errors, warnings };
  }

  const fields = parseFields(extractBlock4(raw));

  const statement: Mt94xStatement = {
    messageType,
    reference: null,
    account: null,
    statementNumber: null,
    sequenceNumber: null,
    balances: [],
    openingBalance: null,
    closingBalance: null,
    dateTimeIndication: null,
    lines: [],
  };

  let interimBalanceCount = 0;
  let currentLine: Mt94xStatementLine | null = null;

  for (const field of fields) {
    switch (field.tag) {
      case "20":
        statement.reference = field.value.trim();
        break;
      case "25":
        statement.account = field.value.trim();
        break;
      case "13D":
        statement.dateTimeIndication = field.value.trim();
        break;
      case "28C": {
        const parts = field.value.trim().split("/");
        statement.statementNumber = parts[0]?.trim() || null;
        statement.sequenceNumber = parts[1]?.trim() || null;
        break;
      }
      case "60F": {
        const balance = parseBalance(field.value, "OPENING", errors);
        if (balance) {
          statement.balances.push(balance);
          statement.openingBalance = balance;
        }
        break;
      }
      case "62F": {
        const balance = parseBalance(field.value, "CLOSING", errors);
        if (balance) {
          statement.balances.push(balance);
          statement.closingBalance = balance;
        }
        break;
      }
      case "60M": {
        const balance = parseBalance(field.value, "INTERIM_OPENING", errors);
        if (balance) statement.balances.push(balance);
        break;
      }
      case "62M": {
        const balance = parseBalance(field.value, "INTERIM_CLOSING", errors);
        if (balance) statement.balances.push(balance);
        break;
      }
      case "64": {
        const balance = parseBalance(field.value, "CLOSING_AVAILABLE", errors);
        if (balance) statement.balances.push(balance);
        break;
      }
      case "65": {
        const balance = parseBalance(field.value, "FORWARD_AVAILABLE", errors);
        if (balance) statement.balances.push(balance);
        break;
      }
      case "34F": {
        const kind: Mt94xBalanceKind = interimBalanceCount === 0 ? "INTERIM_OPENING" : "INTERIM_CLOSING";
        const balance = parseBalance(field.value, kind, errors);
        if (balance) {
          statement.balances.push(balance);
          if (kind === "INTERIM_OPENING") statement.openingBalance = balance;
          else statement.closingBalance = balance;
        }
        interimBalanceCount += 1;
        break;
      }
      case "61": {
        if (currentLine) statement.lines.push(currentLine);
        currentLine = parseStatementLine(field.value, null);
        if (currentLine === null) {
          warnings.push(issue(":61:", "UNPARSEABLE_STATEMENT_LINE", `Could not parse statement line: ${field.value.trim()}`));
        }
        break;
      }
      case "86": {
        if (currentLine) currentLine.narrative = field.value.trim();
        else warnings.push(issue(":86:", "ORPHAN_NARRATIVE", ":86: narrative with no preceding :61: line"));
        break;
      }
      default:
        break;
    }
  }
  if (currentLine) statement.lines.push(currentLine);

  if (!statement.reference) {
    errors.push(issue(":20:", "MISSING_REFERENCE", "MT940/MT942 requires :20:"));
  }
  if (!statement.account) {
    errors.push(issue(":25:", "MISSING_ACCOUNT", "MT940/MT942 requires :25:"));
  }
  if (statement.lines.length === 0) {
    warnings.push(issue(":61:", "NO_STATEMENT_LINES", "statement contains no :61: lines"));
  }

  return {
    messageType,
    statement,
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
