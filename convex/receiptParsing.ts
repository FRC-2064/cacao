/** Conservative suggestions. Amount due, subtotal and balances are not proof of payment. */
export function extractReceipt(subject: string, text: string) {
  const source = subject + "\n" + text;
  const hits = [
    ...source.matchAll(
      /\b(?:amount paid|total paid|grand total|order total|total)\s*[:\-]?\s*(?:USD\s*\$?\s*|\$\s*)([\d,]+\.\d{2})(?!\d)/gi,
    ),
  ];
  const totals = new Set(hits.map((m) => Number(m[1].replaceAll(",", ""))));
  const orderNumber = source.match(
    /\border\s*(?:number\b|no\.?\b|#|id\b)\s*[:#-]?\s*([\w-]*\d[\w-]*)/i,
  )?.[1];
  const stamped = source.match(
    /\b(?:order|purchase|transaction|invoice) date\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/i,
  )?.[1];
  let purchaseDate: string | undefined;
  if (stamped) {
    const [month, day, year] = stamped.split("/");
    const iso = year ? [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-") : stamped;
    const time = Date.parse(iso + "T12:00:00Z");
    if (Number.isFinite(time) && new Date(time).toISOString().startsWith(iso)) purchaseDate = iso;
  }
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
