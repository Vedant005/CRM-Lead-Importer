import { FieldDefinition, TargetSchema, TransformType } from "../schema/types.js";

const NULL_TOKENS = new Set(["n/a", "na", "null", "undefined", "none", "-"]);

export function cleanString(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val).trim();
  return NULL_TOKENS.has(s.toLowerCase()) ? "" : s;
}

export function extractEmails(text: string): string[] {
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
  return matches ? Array.from(new Set(matches.map((m) => m.toLowerCase()))) : [];
}

export function extractPhoneParts(raw: string, defaultCountryCode = "+91"): {
  countryCode: string;
  localNumber: string;
  e164: string;
} {
  const trimmed = cleanString(raw);
  if (!trimmed) return { countryCode: "", localNumber: "", e164: "" };

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7) return { countryCode: "", localNumber: digits, e164: "" };

  let countryCode = defaultCountryCode;
  let localNumber = digits;

  if (digits.length === 10) {
    countryCode = defaultCountryCode;
    localNumber = digits;
  } else if (digits.length === 11 && digits.startsWith("1")) {
    countryCode = "+1";
    localNumber = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith("91")) {
    countryCode = "+91";
    localNumber = digits.slice(2);
  } else if (digits.length === 12 && digits.startsWith("44")) {
    countryCode = "+44";
    localNumber = digits.slice(2);
  } else if (hasPlus && digits.length > 10) {
    const prefixLen = digits.length - 10;
    countryCode = `+${digits.slice(0, prefixLen)}`;
    localNumber = digits.slice(prefixLen);
  }

  return { countryCode, localNumber, e164: `${countryCode}${localNumber}` };
}

export function toIsoDate(raw: string): string {
  const s = cleanString(raw);
  if (!s) return "";
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return d.toISOString().replace("T", " ").substring(0, 19);
  }
  return "";
}

export function matchEnumValue(raw: string, field: FieldDefinition): string {
  const s = cleanString(raw);
  if (!s) return String(field.defaultValue ?? "");
  const allowed = field.enumValues || [];
  if (allowed.length === 0) return s;

  const normalizedInput = s.toLowerCase().replace(/[-\s]+/g, "_");
  for (const candidate of allowed) {
    if (candidate.toLowerCase() === normalizedInput) return candidate;
  }

  const upper = s.toUpperCase();
  if (allowed.includes("SALE_DONE") && (upper.includes("SALE") || upper.includes("WON") || upper.includes("CLOSED") || upper.includes("BOOKED"))) {
    return "SALE_DONE";
  }
  if (allowed.includes("BAD_LEAD") && (upper.includes("BAD") || upper.includes("LOST") || upper.includes("JUNK") || upper.includes("NOT INTERESTED") || upper.includes("SPAM"))) {
    return "BAD_LEAD";
  }
  if (allowed.includes("DID_NOT_CONNECT") && (upper.includes("CONNECT") || upper.includes("RING") || upper.includes("BUSY") || upper.includes("VOICEMAIL") || upper.includes("NO RESPONSE"))) {
    return "DID_NOT_CONNECT";
  }
  if (allowed.includes("GOOD_LEAD_FOLLOW_UP") && (upper.includes("INTEREST") || upper.includes("FOLLOW") || upper.includes("DEMO") || upper.includes("CALLBACK"))) {
    return "GOOD_LEAD_FOLLOW_UP";
  }

  for (const candidate of allowed) {
    if (normalizedInput.includes(candidate.toLowerCase()) || candidate.toLowerCase().includes(normalizedInput)) {
      return candidate;
    }
  }
  return String(field.defaultValue ?? "");
}

export function applyTransformPipeline(
  rawValue: string,
  transforms: TransformType[],
  field?: FieldDefinition
): unknown {
  let current: unknown = cleanString(rawValue);

  for (const t of transforms) {
    const str = String(current ?? "");
    switch (t) {
      case "trim":
        current = str.trim();
        break;
      case "lowercase":
        current = str.toLowerCase();
        break;
      case "uppercase":
        current = str.toUpperCase();
        break;
      case "digits_only":
        current = str.replace(/\D/g, "");
        break;
      case "iso_date":
        current = toIsoDate(str);
        break;
      case "e164_phone":
        current = extractPhoneParts(str).e164;
        break;
      case "country_code":
        current = extractPhoneParts(str).countryCode || (str.startsWith("+") ? str : str ? `+${str}` : "");
        break;
      case "local_phone":
        current = extractPhoneParts(str).localNumber;
        break;
      case "enum_match":
        current = field ? matchEnumValue(str, field) : str;
        break;
      case "number_parse": {
        const cleaned = str.replace(/[^0-9.-]/g, "");
        current = cleaned === "" ? undefined : Number(cleaned);
        break;
      }
      case "boolean_parse": {
        const lower = str.toLowerCase();
        if (["true", "1", "yes", "y"].includes(lower)) current = true;
        else if (["false", "0", "no", "n"].includes(lower)) current = false;
        else current = undefined;
        break;
      }
    }
  }
  return current;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[n];
}

export function stringSimilarity(a: string, b: string): number {
  const s1 = a.trim().toLowerCase();
  const s2 = b.trim().toLowerCase();
  if (!s1 && !s2) return 1;
  const maxLen = Math.max(s1.length, s2.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(s1, s2) / maxLen;
}

export function dedupeRecords<T extends { record: Record<string, unknown> }>(
  items: T[],
  schema: TargetSchema,
  fuzzyThreshold?: number
): { unique: T[]; dedupedCount: number } {
  const keys = schema.dedupeKey;
  if (!keys || keys.length === 0) return { unique: items, dedupedCount: 0 };

  const seen = new Set<string>();
  const seenSignatures: string[] = [];
  const unique: T[] = [];
  let dedupedCount = 0;

  for (const item of items) {
    const parts = keys.map((k) => String(item.record[k] ?? "").trim().toLowerCase()).filter(Boolean);
    if (parts.length === 0) {
      unique.push(item);
      continue;
    }
    const sig = parts.join("::");
    if (seen.has(sig)) {
      dedupedCount++;
      continue;
    }
    if (fuzzyThreshold && fuzzyThreshold > 0 && fuzzyThreshold < 1) {
      const isFuzzyDup = seenSignatures.some((prev) => stringSimilarity(prev, sig) >= fuzzyThreshold);
      if (isFuzzyDup) {
        dedupedCount++;
        continue;
      }
      seenSignatures.push(sig);
    }
    seen.add(sig);
    unique.push(item);
  }
  return { unique, dedupedCount };
}
