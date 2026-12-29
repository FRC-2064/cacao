import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalQuery } from "./_generated/server";
import { requireWriter } from "./auth";

const USER_AGENT = "Cacao/0.6 (+https://finance.2064.team)";
const REQUEST_TIMEOUT_MS = 8000;
const MAX_BATCH = 25;
const CONCURRENCY = 4;

export interface PartLookupResult {
  ok: boolean;
  title?: string;
  vendor?: string;
  partNumber?: string;
  unitCents?: number;
  itemLink?: string;
  error?: string;
}

/** Internal auth check called by the public lookup action so only approved writers can trigger outbound fetches. */
export const assertWriter = internalQuery({
  args: {},
  handler: async (ctx) => {
    await requireWriter(ctx);
    return true;
  },
});

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .trim();
}

function priceToCents(raw: unknown): number | undefined {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) : undefined;
  }
  if (typeof raw !== "string") return undefined;
  const n = Number(raw.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : undefined;
}

async function fetchWithTimeout(url: string, accept = "application/json") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: accept },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

type SupportedVendor = "wcp" | "rev" | "andymark" | "thriftybot" | "sds";

interface LookupTarget {
  vendor: SupportedVendor;
  sku?: string;
  handle?: string;
  canonicalUrl?: string;
}

export function classifyLookupTarget(input: {
  sku?: string;
  url?: string;
  vendor?: string;
}): LookupTarget | null {
  const rawSku = input.sku?.trim();
  const rawUrl = input.url?.trim();
  const rawVendor = input.vendor?.trim().toLowerCase() ?? "";

  // 1. Explicit allowlisted product URL takes priority.
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (["http:", "https:"].includes(parsed.protocol)) {
        const host = parsed.hostname.toLowerCase();
        const path = parsed.pathname.replace(/\/+$/, "");
        if (host === "wcproducts.com" || host === "www.wcproducts.com") {
          const m = path.match(/^\/products\/([a-z0-9-]+)$/i);
          if (m) return { vendor: "wcp", sku: rawSku, handle: m[1].toLowerCase() };
        }
        if (host === "revrobotics.com" || host === "www.revrobotics.com") {
          const slug = path.replace(/^\/+/, "");
          if (slug && !slug.includes("/")) {
            return {
              vendor: "rev",
              sku: rawSku || slug.toUpperCase(),
              handle: slug.toLowerCase(),
              canonicalUrl: `https://www.revrobotics.com/${slug.toLowerCase()}/`,
            };
          }
        }
        if (host === "andymark.com" || host === "www.andymark.com") {
          const m = path.match(/^\/products\/([a-z0-9-]+)$/i);
          if (m) return { vendor: "andymark", sku: rawSku, handle: m[1].toLowerCase() };
        }
        if (host === "thethriftybot.com" || host === "www.thethriftybot.com") {
          const m = path.match(/^\/products\/([a-z0-9-]+)$/i);
          if (m) return { vendor: "thriftybot", sku: rawSku, handle: m[1].toLowerCase() };
        }
        if (host === "swervedrivespecialties.com" || host === "www.swervedrivespecialties.com") {
          const m = path.match(/^\/products\/([a-z0-9-]+)$/i);
          if (m) return { vendor: "sds", sku: rawSku, handle: m[1].toLowerCase() };
        }
      }
    } catch {
      // ignore invalid URL and fall back to SKU
    }
  }

  // 2. SKU prefix / vendor hint detection.
  if (!rawSku) return null;
  const upper = rawSku.toUpperCase();
  if (/^(WCP|BND)-[A-Z0-9-]+$/.test(upper) || rawVendor.includes("west coast") || rawVendor === "wcp") {
    return { vendor: "wcp", sku: upper, handle: upper.toLowerCase() };
  }
  if (/^REV-\d{2}-\d{4}[A-Z0-9-]*$/.test(upper) || rawVendor.includes("rev")) {
    return {
      vendor: "rev",
      sku: upper,
      handle: upper.toLowerCase(),
      canonicalUrl: `https://www.revrobotics.com/${upper.toLowerCase()}/`,
    };
  }
  if (/^AM-\d{3,5}[A-Z0-9-]*$/.test(upper) || rawVendor.includes("andymark")) {
    return { vendor: "andymark", sku: rawSku };
  }
  if (/^TTB-\d{3,5}[A-Z0-9-]*$/.test(upper) || rawVendor.includes("thrifty")) {
    return { vendor: "thriftybot", sku: upper };
  }
  if (/^SDS-[A-Z0-9-]+$/.test(upper) || rawVendor.includes("swerve drive specialties")) {
    return { vendor: "sds", sku: upper };
  }
  return null;
}

async function lookupShopifySuggest(
  origin: string,
  vendorLabel: string,
  query: string,
  fallbackSku?: string,
): Promise<PartLookupResult> {
  const url = `${origin}/search/suggest.json?q=${encodeURIComponent(query)}&resources[type]=product`;
  const res = await fetchWithTimeout(url, "application/json");
  if (!res.ok) return { ok: false, error: `${vendorLabel} returned HTTP ${res.status}` };
  const data = (await res.json()) as {
    resources?: {
      results?: {
        products?: Array<{ title?: string; price?: string; handle?: string; url?: string }>;
      };
    };
  };
  const product = data.resources?.results?.products?.[0];
  if (!product?.title) return { ok: false, error: `No ${vendorLabel} match for "${query}"` };
  const cleanHandle = product.handle?.trim();
  const cleanPath = cleanHandle
    ? `/products/${cleanHandle}`
    : product.url?.split("?")[0] ?? "";
  return {
    ok: true,
    title: product.title.trim(),
    vendor: vendorLabel,
    partNumber: fallbackSku,
    unitCents: priceToCents(product.price),
    itemLink: cleanPath ? `${origin}${cleanPath}` : undefined,
  };
}

async function lookupWcp(target: LookupTarget): Promise<PartLookupResult> {
  const handle = target.handle ?? target.sku?.toLowerCase();
  if (handle) {
    const res = await fetchWithTimeout(`https://wcproducts.com/products/${encodeURIComponent(handle)}.json`);
    if (res.ok) {
      const data = (await res.json()) as {
        product?: {
          title?: string;
          handle?: string;
          variants?: Array<{ sku?: string; price?: string; title?: string }>;
        };
      };
      const prod = data.product;
      if (prod?.title) {
        const wanted = target.sku?.toUpperCase();
        const variant =
          (wanted ? prod.variants?.find((v) => v.sku?.toUpperCase() === wanted) : undefined) ??
          prod.variants?.[0];
        const variantSuffix =
          variant?.title && variant.title !== "Default Title" ? ` (${variant.title})` : "";
        return {
          ok: true,
          title: `${prod.title.trim()}${variantSuffix}`,
          vendor: "West Coast Products",
          partNumber: variant?.sku?.trim() || target.sku,
          unitCents: priceToCents(variant?.price),
          itemLink: `https://wcproducts.com/products/${prod.handle ?? handle}`,
        };
      }
    }
  }
  const q = target.sku ?? target.handle ?? "";
  if (!q) return { ok: false, error: "Enter a WCP SKU or product URL." };
  return lookupShopifySuggest("https://wcproducts.com", "West Coast Products", q, target.sku);
}

async function lookupRev(target: LookupTarget): Promise<PartLookupResult> {
  const url = target.canonicalUrl;
  if (!url) return { ok: false, error: "Enter a REV SKU (e.g. REV-21-1652) or product URL." };
  const res = await fetchWithTimeout(url, "text/html");
  if (!res.ok) return { ok: false, error: `REV Robotics returned HTTP ${res.status}` };
  const html = await res.text();
  const titleMatch =
    html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) ??
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:title["']/i);
  const priceMatch =
    html.match(/<meta\s+property=["']product:price:amount["']\s+content=["']([^"']+)["']/i) ??
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']product:price:amount["']/i);
  if (!titleMatch?.[1]) return { ok: false, error: `No REV Robotics match for "${target.sku ?? url}"` };
  return {
    ok: true,
    title: decodeHtmlEntities(titleMatch[1]),
    vendor: "REV Robotics",
    partNumber: target.sku,
    unitCents: priceToCents(priceMatch?.[1]),
    itemLink: url,
  };
}

export async function resolvePart(input: {
  sku?: string;
  url?: string;
  vendor?: string;
}): Promise<PartLookupResult> {
  const target = classifyLookupTarget(input);
  if (!target) {
    return {
      ok: false,
      error: "Unsupported vendor. Lookup supports WCP, REV, AndyMark, Thrifty Bot, and SDS.",
    };
  }
  try {
    if (target.vendor === "wcp") return await lookupWcp(target);
    if (target.vendor === "rev") return await lookupRev(target);
    if (target.vendor === "andymark") {
      return await lookupShopifySuggest(
        "https://andymark.com",
        "AndyMark",
        target.sku ?? target.handle?.replace(/-/g, " ") ?? "",
        target.sku,
      );
    }
    if (target.vendor === "thriftybot") {
      return await lookupShopifySuggest(
        "https://www.thethriftybot.com",
        "The Thrifty Bot",
        target.sku ?? target.handle?.replace(/-/g, " ") ?? "",
        target.sku,
      );
    }
    return await lookupShopifySuggest(
      "https://www.swervedrivespecialties.com",
      "Swerve Drive Specialties",
      target.sku ?? target.handle?.replace(/-/g, " ") ?? "",
      target.sku,
    );
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Lookup failed.",
    };
  }
}

export const lookupParts = action({
  args: {
    queries: v.array(
      v.object({
        sku: v.optional(v.string()),
        url: v.optional(v.string()),
        vendor: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args): Promise<PartLookupResult[]> => {
    await ctx.runQuery(internal.partLookup.assertWriter, {});
    if (args.queries.length === 0) return [];
    if (args.queries.length > MAX_BATCH) {
      throw new ConvexError(`Look up at most ${MAX_BATCH} parts at a time.`);
    }
    const results: PartLookupResult[] = new Array(args.queries.length);
    let cursor = 0;
    async function worker() {
      while (cursor < args.queries.length) {
        const index = cursor++;
        results[index] = await resolvePart(args.queries[index]);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, args.queries.length) }, () => worker()),
    );
    return results;
  },
});
