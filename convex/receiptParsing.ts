/**
 * Conservative receipt text extraction shared between Gmail imports and
 * browser-uploaded PDF receipts.
 *
 * Amount due, subtotals and balances are never treated as proof of payment.
 * Public field suggestions (vendor, title, order number) deliberately exclude
 * personal names, street addresses, phone numbers, emails and card digits.
 */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const MONTH_PATTERN =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";

const KNOWN_DOMAINS: Record<string, string> = {
  "staples.com": "Staples",
  "amazon.com": "Amazon",
  "andymark.com": "AndyMark",
  "revrobotics.com": "REV Robotics",
  "wcproducts.com": "WestCoast Products",
  "mcmaster.com": "McMaster-Carr",
  "digikey.com": "DigiKey",
  "mouser.com": "Mouser",
  "sendcutsend.com": "SendCutSend",
  "homedepot.com": "The Home Depot",
  "lowes.com": "Lowe's",
  "uline.com": "Uline",
  "grainger.com": "Grainger",
  "harborfreight.com": "Harbor Freight",
  "bambulab.com": "Bambu Lab",
  "prusa3d.com": "Prusa",
  "gobilda.com": "goBILDA",
  "vexrobotics.com": "VEX Robotics",
  "ctr-electronics.com": "CTRE",
  "swervedrivespecialties.com": "Swerve Drive Specialties",
  "thriftybot.com": "The Thrifty Bot",
  "thethriftybot.com": "The Thrifty Bot",
  "reduxrobotics.com": "Redux Robotics",
  "studica.com": "Studica",
  "pololu.com": "Pololu",
  "sparkfun.com": "SparkFun",
  "adafruit.com": "Adafruit",
  "fastenal.com": "Fastenal",
  "zoro.com": "Zoro",
  "walmart.com": "Walmart",
  "target.com": "Target",
  "costco.com": "Costco",
  "bestbuy.com": "Best Buy",
  "officedepot.com": "Office Depot",
  "michaels.com": "Michaels",
  "joann.com": "Joann",
  "bhphotovideo.com": "B&H Photo",
  "firstinspires.org": "FIRST",
};

const IGNORED_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "2064.team",
  "w3.org",
  "schema.org",
  "example.com",
]);

function toIsoDate(year: number, month: number, day: number): string | undefined {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const time = Date.parse(iso + "T12:00:00Z");
  if (!Number.isFinite(time) || !new Date(time).toISOString().startsWith(iso)) return undefined;
  return iso;
}

function parseExplicitDate(raw: string): string | undefined {
  const s = raw.trim().replace(/\s+/g, " ");
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) return toIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));

  const slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slashMatch) {
    const rawYear = Number(slashMatch[3]);
    const year = slashMatch[3].length === 2 ? 2000 + rawYear : rawYear;
    return toIsoDate(year, Number(slashMatch[1]), Number(slashMatch[2]));
  }

  const mdyMatch = s.match(new RegExp(`^(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})$`, "i"));
  if (mdyMatch) {
    const month = MONTHS[mdyMatch[1].toLowerCase()];
    if (month) return toIsoDate(Number(mdyMatch[3]), month, Number(mdyMatch[2]));
  }

  const dmyMatch = s.match(new RegExp(`^(\\d{1,2})\\s+(${MONTH_PATTERN})\\.?\\s+(\\d{4})$`, "i"));
  if (dmyMatch) {
    const month = MONTHS[dmyMatch[2].toLowerCase()];
    if (month) return toIsoDate(Number(dmyMatch[3]), month, Number(dmyMatch[1]));
  }
  return undefined;
}

function parseMonthDayWithReference(monthName: string, dayNum: number, referenceIso?: string): string | undefined {
  const month = MONTHS[monthName.toLowerCase()];
  if (!month) return undefined;
  const refDate = referenceIso ? new Date(referenceIso + "T12:00:00Z") : new Date();
  const baseYear = refDate.getUTCFullYear();
  const refMs = refDate.getTime();
  // Prefer a date on or shortly after the order date (handles Dec -> Jan year rollover).
  const candidates = [baseYear, baseYear + 1]
    .map((y) => toIsoDate(y, month, dayNum))
    .filter((d): d is string => Boolean(d));
  for (const iso of candidates) {
    const deltaDays = (Date.parse(iso + "T12:00:00Z") - refMs) / 86_400_000;
    if (deltaDays >= -1 && deltaDays <= 240) return iso;
  }
  return candidates[0];
}

const DATE_TOKEN = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|(?:${MONTH_PATTERN})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|\\d{1,2}\\s+(?:${MONTH_PATTERN})\\.?\\s+\\d{4})`;

function parseDateValue(text: string): string | undefined {
  const labeled = text.match(
    new RegExp(
      `\\b(?:order|purchase|transaction|invoice)\\s+date\\s*[:\\-]?\\s*(${DATE_TOKEN})\\b|\\b(?:order\\s+placed|purchased\\s+on|date\\s+ordered)\\s*[:\\-]?\\s*(${DATE_TOKEN})\\b`,
      "i",
    ),
  );
  const raw = labeled?.[1] ?? labeled?.[2];
  return raw ? parseExplicitDate(raw) : undefined;
}

/** Conservative suggestions. Amount due, subtotal and balances are not proof of payment. */
export function extractReceipt(subject: string, text: string) {
  const source = subject + "\n" + text;
  const labelHits = [
    ...source.matchAll(
      /\b(merchandise\s+|items?\s+|product\s+)?(?:amount paid|total paid|amount charged|total charged|grand total|order total|total)\s*[:\-]?\s*(?:USD\s*\$?\s*|\$\s*)([\d,]+\.\d{2})(?!\d)/gi,
    ),
  ]
    .filter((m) => !m[1]) // A merchandise total leaves out shipping and tax.
    .map((m) => Number(m[2].replaceAll(",", "")));
  const chargedHits = [
    ...source.matchAll(/(?:USD\s*\$?\s*|\$\s*)([\d,]+\.\d{2})\s+charged\b/gi),
  ].map((m) => Number(m[1].replaceAll(",", "")));
  const totals = new Set([...labelHits, ...chargedHits]);

  const orderNumber = source.match(
    /\b(?:sales\s*)?order\s*(?:number\b|no\.?\b|#|id\b)\s*[:#-]?\s*([\w-]*\d[\w-]*)/i,
  )?.[1];
  const purchaseDate = parseDateValue(source);
  const foreignCurrency = /\b(?:CAD|AUD|NZD|EUR|GBP)\b|[€£]/i.test(source);
  return {
    purchaseDate,
    total: !foreignCurrency && totals.size === 1 ? [...totals][0] : undefined,
    orderNumber,
    shipping:
      /\b(shipped|delivered|out for delivery|shipping (?:update|confirmation)|on (?:its|the) way)\b/i.test(
        subject,
      ),
  };
}

function hostToVendor(rawHost: string): string | undefined {
  const host = rawHost.toLowerCase().replace(/^www\./, "").replace(/^m\./, "").replace(/^shop\./, "").replace(/^store\./, "");
  const parts = host.split(".");
  if (parts.length < 2) return undefined;
  const registrable = parts.slice(-2).join(".");
  if (IGNORED_DOMAINS.has(registrable) || IGNORED_DOMAINS.has(host)) return undefined;
  if (KNOWN_DOMAINS[registrable]) return KNOWN_DOMAINS[registrable];
  const base = parts[parts.length - 2];
  if (!base || base.length < 2) return undefined;
  return base
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function extractVendor(text: string): string | undefined {
  // 1. Check URLs (very reliable on browser-printed online order confirmations).
  for (const match of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) {
    const candidate = hostToVendor(match[1]);
    if (candidate) return candidate;
  }

  // 2. Check explicit merchant/seller labels.
  const labeled = text.match(/^\s*(?:vendor|merchant|seller|sold\s+by|store)\s*[:\-]\s*([^\n]{2,80})$/im);
  if (labeled) {
    const cleaned = labeled[1].trim();
    if (cleaned && !/@/.test(cleaned) && !/\d{3}[-.)\s]+\d{3}/.test(cleaned)) {
      return cleaned.slice(0, 80);
    }
  }

  // 3. Check known vendor names directly in the text.
  for (const name of Object.values(KNOWN_DOMAINS)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(text)) return name;
  }

  // 4. Check non-personal sender/support emails embedded in the invoice.
  for (const match of text.matchAll(/\b[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})\b/gi)) {
    const candidate = hostToVendor(match[1]);
    if (candidate) return candidate;
  }

  return undefined;
}

function extractExpectedDeliveryDate(text: string, referenceIso?: string): string | undefined {
  const fullDateToken = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|(?:${MONTH_PATTERN})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})`;
  const weekdayPrefix = `(?:(?:Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)(?:day)?\\.?\\s*,?\\s*)?`;
  const trigger = `(?:expected\\s+delivery|estimated\\s+delivery|delivery\\s+by|delivers\\s+by|arriving\\s+by|arriving|est\\.?\\s+delivery)`;

  const fullMatch = text.match(
    new RegExp(`\\b${trigger}\\s*[:\\-]?\\s*${weekdayPrefix}(${fullDateToken})`, "i"),
  );
  if (fullMatch?.[1]) return parseExplicitDate(fullMatch[1]);

  const monthDayMatch = text.match(
    new RegExp(
      `\\b${trigger}\\s*[:\\-]?\\s*${weekdayPrefix}(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`,
      "i",
    ),
  );
  if (monthDayMatch?.[1] && monthDayMatch?.[2]) {
    return parseMonthDayWithReference(monthDayMatch[1], Number(monthDayMatch[2]), referenceIso);
  }
  return undefined;
}

const NON_ITEM_LINE =
  /^(?:amount\b|unit\s+price|[\d\s$,.]+$|thank you|a confirmation|order\b|shipping\b|billing\b|address\b|payment\b|master|visa|amex|discover|items?\s*\(|subtotal|coupons?|discount|estimated\s+tax|sales\s+tax|tax\b|total\b|grand\s+total|ordered\b|delivery\b|arriving\b|qty\b|quantity\b|price\b|item\s*#|model\s*#|sku\b|part\s*#|page\s+\d|\d+\s+of\s+\d+|\$\d|free\b|https?:\/\/)/i;

function looksLikePiiOrNoise(line: string): boolean {
  if (line.length < 4 || line.length > 140) return true;
  if (NON_ITEM_LINE.test(line)) return true;
  if (/@/.test(line)) return true;
  if (/\b\d{5}(?:-\d{4})?\b/.test(line)) return true; // US ZIP code
  if (/(?:\(\d{3}\)|\b\d{3}[-.\s])\s*\d{3}[-.\s]\d{4}\b/.test(line)) return true; // phone
  if (/[•*]{3,}\s*\d{4}\b/.test(line)) return true; // masked card
  if (/^\d+\s+[\w\s]+(?:rd|road|st|street|ave|avenue|ln|lane|dr|drive|blvd|ct|court|way|pl|place)\.?\b/i.test(line)) {
    return true; // street address
  }
  if (/^[A-Za-z\s.'-]+,\s*[A-Z]{2}\b/.test(line)) return true; // City, ST
  if (/^\d+\s*@\s*\$/.test(line)) return true; // quantity x price line
  if (/^\$?[\d,.]+$/.test(line)) return true;
  return false;
}

function cleanLineItem(raw: string): string {
  return raw
    .replace(/\s+\$[\d,]+\.\d{2}\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function extractSuggestedTitle(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Strategy 1: Product lines immediately followed by an Item # / Model # / SKU / Qty @ $ line.
  const structuredItems: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (
      /^(?:item\s*#|model\s*#|sku\b|part\s*(?:#|no\.?|number)\b|qty\b|\d+\s*@\s*\$)/i.test(lines[i])
    ) {
      const candidate = cleanLineItem(lines[i - 1]);
      if (candidate && !looksLikePiiOrNoise(candidate) && !structuredItems.includes(candidate)) {
        structuredItems.push(candidate);
      }
    }
  }
  if (structuredItems.length === 1) return structuredItems[0];
  if (structuredItems.length > 1) {
    return `${structuredItems[0]} (+${structuredItems.length - 1} more)`.slice(0, 120);
  }

  // Strategy 2: A line inside an items section ending with a dollar amount (not summary rows).
  const itemLines: string[] = [];
  for (const line of lines) {
    if (!/\$\s*[\d,]+\.\d{2}\s*$/.test(line)) continue;
    const candidate = cleanLineItem(line);
    if (candidate && !looksLikePiiOrNoise(candidate)) {
      itemLines.push(candidate);
    }
  }
  if (itemLines.length === 1) return itemLines[0];
  if (itemLines.length > 1) return `${itemLines[0]} (+${itemLines.length - 1} more)`.slice(0, 120);

  return undefined;
}

export interface UploadedReceiptSuggestions {
  vendor?: string;
  suggestedTitle?: string;
  total?: number;
  purchaseDate?: string;
  orderNumber?: string;
  expectedDeliveryDate?: string;
  shipping: boolean;
}

/** A receipt's own "Date:" line, used only when no order or purchase date is labelled. */
function looseDate(text: string): string | undefined {
  const match = text.match(new RegExp(`^\\s*date\\s*:\\s*(${DATE_TOKEN})\\b`, "im"));
  return match ? parseExplicitDate(match[1]) : undefined;
}

/** Order numbers sitting under an "Order #" column heading, when only one is printed. */
function looseOrderNumber(text: string): string | undefined {
  if (!/\border\s*#/i.test(text)) return undefined;
  const found = new Set([...text.matchAll(/(?:^|\s)#([A-Z]{0,4}\d{6,})\b/g)].map((m) => m[1]));
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * Richer extraction for user-uploaded PDFs (where there is no email From/Subject
 * header). Built on top of `extractReceipt` so total/order/date parsing stay
 * aligned with Gmail imports.
 */
export function extractUploadedReceipt(filename: string, text: string): UploadedReceiptSuggestions {
  const stem = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const base = extractReceipt(stem, text);
  const vendor = extractVendor(text);
  const purchaseDate = base.purchaseDate ?? looseDate(text);
  const expectedDeliveryDate = extractExpectedDeliveryDate(text, purchaseDate);
  const suggestedTitle = extractSuggestedTitle(text);
  return {
    vendor,
    suggestedTitle,
    total: base.total,
    purchaseDate,
    orderNumber: base.orderNumber ?? looseOrderNumber(text),
    expectedDeliveryDate,
    shipping: base.shipping,
  };
}

/** Readable text of an email, for one that may only carry an HTML body. */
export function emailBodyText(email: { text?: string; html?: string }): string {
  return (
    email.text ||
    (email.html ?? "")
      .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&(?:nbsp|#160);/gi, " ")
      .replace(/&amp;/gi, "&")
  );
}

/**
 * Details from an email someone saved and uploaded. The sender and the date
 * count only when the vendor sent it, so a forwarded copy never shows the
 * person who forwarded it.
 */
export function extractEmailReceipt(email: {
  subject: string;
  from: string;
  received?: Date;
  text: string;
}): UploadedReceiptSuggestions {
  const base = extractReceipt(email.subject, email.text);
  const sender = hostToVendor(email.from.split("@")[1] ?? "");
  const received =
    sender && email.received
      ? new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/New_York",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(email.received)
      : undefined;
  const purchaseDate = base.purchaseDate ?? looseDate(email.text) ?? received;
  return {
    vendor: sender ?? extractVendor(email.text),
    total: base.total,
    purchaseDate,
    orderNumber: base.orderNumber ?? looseOrderNumber(email.text),
    expectedDeliveryDate: extractExpectedDeliveryDate(email.text, purchaseDate),
    shipping: base.shipping,
  };
}
