"use node";

import { gzipSync } from "node:zlib";
import { internalAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import PostalMime from "postal-mime";
import { extractText } from "unpdf";
import { extractReceipt } from "./receiptParsing";

const base = "https://gmail.googleapis.com/gmail/v1/users/me/";
const maxBytes = 12 * 1024 * 1024;
type Credentials = { mailbox: string; client_id: string; client_secret: string; refresh_token: string };
class SyncError extends Error {}
class GmailError extends SyncError {
  constructor(readonly status: number) {
    super(`Gmail returned HTTP ${status}. Check the mailbox connection.`);
  }
}
async function gmail<T>(token: string, path: string, params: Record<string, string> = {}): Promise<T> {
  const res = await fetch(base + path + "?" + new URLSearchParams(params), {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new GmailError(res.status);
  return res.json();
}

async function importMessage(ctx: ActionCtx, token: string, mailbox: string, label: string, id: string) {
  type Metadata = {
    threadId?: string;
    labelIds?: string[];
    sizeEstimate: number;
    snippet?: string;
    internalDate: string;
    payload?: { headers?: { name: string; value: string }[] };
  };
  const path = "messages/" + encodeURIComponent(id);
  const meta = await gmail<Metadata>(token, path, {
    format: "metadata",
    fields: "threadId,labelIds,sizeEstimate,internalDate,snippet,payload(headers)",
  });
  if (!meta.labelIds?.includes(label) || meta.labelIds.some((x) => x === "TRASH" || x === "SPAM"))
    return;
  const headers = meta.payload?.headers ?? [];
  let subject = headers.find((h) => h.name.toLowerCase() === "subject")?.value || "Untitled email";
  let vendor =
    headers
      .find((h) => h.name.toLowerCase() === "from")
      ?.value.split("<")[0]
      .trim() || "";
  let body = meta.snippet ?? "";
  let pdfText = "";
  let notice: string | undefined;
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  const attachments: { index: number; name: string }[] = [];
  if (meta.sizeEstimate <= maxBytes) {
    const raw = await gmail<{ raw: string; labelIds?: string[] }>(token, path, {
      format: "raw",
      fields: "raw,labelIds",
    });
    if (!raw.labelIds?.includes(label) || raw.labelIds.some((x) => x === "TRASH" || x === "SPAM"))
      return;
    if (raw.raw.length <= Math.ceil((maxBytes * 4) / 3))
      bytes = Uint8Array.from(Buffer.from(raw.raw, "base64url"));
  }
  if (bytes) {
    try {
      const email = await PostalMime.parse(bytes);
      subject = email.subject || subject;
      vendor = email.from?.name || email.from?.address?.split("@")[1] || vendor;
      body =
        email.text ||
        email.html?.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ") ||
        body;
      for (const [index, part] of email.attachments.entries()) {
        if (part.related || !/^(application\/pdf|image\/(png|jpeg|webp))$/.test(part.mimeType)) continue;
        attachments.push({ index, name: (part.filename || `Attachment ${index + 1}`).slice(0, 180) });
        if (
          part.mimeType === "application/pdf" &&
          typeof part.content !== "string" &&
          attachments.length <= 3
        ) {
          try {
            const result = await extractText(new Uint8Array(part.content), {
              mergePages: true,
              pages: [1, 2, 3, 4, 5, 6, 7, 8],
            });
            pdfText += "\n" + result.text.slice(0, 32000);
          } catch {
            notice = "Review the original attachment to confirm its details.";
          }
        }
      }
    } catch {
      notice = "Open the original email to review its contents.";
    }
  } else {
    notice = "This email exceeds the archive limit. Open the original in Gmail.";
  }
  const text = body.slice(0, 32000) + pdfText;
  const { purchaseDate, ...suggestions } = extractReceipt(subject, text);
  const received = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Number(meta.internalDate)));
  let original: Doc<"receipts">["original"];
  let originalEncoding: Doc<"receipts">["originalEncoding"];
  if (bytes) {
    const compressed = gzipSync(bytes, { level: 9 });
    const useGzip = compressed.byteLength < bytes.byteLength * 0.95;
    original = await ctx.storage.store(
      new Blob([useGzip ? new Uint8Array(compressed) : bytes], {
        type: useGzip ? "application/gzip" : "message/rfc822",
      }),
    );
    originalEncoding = useGzip ? "gzip" : undefined;
  }
  await ctx.runMutation(internal.receipts.ingest, {
    mailbox,
    messageId: id,
    threadId: meta.threadId,
    subject: subject.slice(0, 400),
    vendor: vendor.slice(0, 200),
    date: purchaseDate ?? received,
    ...suggestions,
    excerpt: text.slice(0, 12000),
    original,
    originalEncoding,
    attachments: attachments.slice(0, 50),
    notice,
  });
}

type Msg = { message: { id: string } };
type History = {
  historyId: string;
  nextPageToken?: string;
  history?: { labelsAdded?: (Msg & { labelIds: string[] })[]; messagesAdded?: Msg[] }[];
};

async function syncPage(ctx: ActionCtx, config: Credentials, old: Doc<"receiptSync"> | null) {
  const { mailbox, client_id, client_secret, refresh_token } = config;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok)
    throw new SyncError(
      "Google could not refresh the mailbox connection. Check the credentials or reconnect.",
    );
  const { access_token: token } = await res.json();
  const profile = await gmail<{ emailAddress: string; historyId: string }>(token, "profile");
  if (profile.emailAddress.toLowerCase() !== mailbox)
    throw new SyncError("The authorized Google mailbox does not match the configured address.");
  const labels = await gmail<{ labels: { name: string; id: string }[] }>(token, "labels");
  const label = labels.labels.find((l) => l.name === "Cacao Receipts")?.id;
  if (!label) throw new SyncError("Create the Cacao Receipts label in the connected mailbox.");
  const revision = old?.revision ?? 0;
  const reset = !old?.historyId || old.labelId !== label;
  let historyId = reset ? profile.historyId : old.historyId!;
  let backfill = reset || old.backfill;
  const paging: Record<string, string> = { maxResults: "10" };
  if (!reset && old.pageToken) paging.pageToken = old.pageToken;
  let ids: string[], next: string | undefined;
  try {
    if (backfill) {
      const page = await gmail<{ messages?: { id: string }[]; nextPageToken?: string }>(
        token,
        "messages",
        { ...paging, labelIds: label },
      );
      ids = (page.messages ?? []).map((m) => m.id);
      next = page.nextPageToken;
    } else {
      const page = await gmail<History>(token, "history", {
        ...paging,
        startHistoryId: historyId,
        labelId: label,
      });
      ids = (page.history ?? []).flatMap((h) =>
        [
          ...(h.messagesAdded ?? []),
          ...(h.labelsAdded ?? []).filter((l) => l.labelIds.includes(label)),
        ].map((m) => m.message.id),
      );
      next = page.nextPageToken;
      if (!next) historyId = page.historyId;
    }
  } catch (e) {
    if (!(
      e instanceof GmailError &&
      ((e.status === 404 && !backfill) || (e.status === 400 && paging.pageToken))
    ))
      throw e;
    await ctx.runMutation(internal.receiptSync.advance, {
      mailbox,
      revision,
      labelId: label,
      historyId: profile.historyId,
      backfill: true,
      more: true,
    });
    return;
  }
  const unseen = await ctx.runQuery(internal.receipts.unseen, { mailbox, ids });
  for (const id of unseen) {
    try {
      await importMessage(ctx, token, mailbox, label, id);
    } catch (e) {
      if (!(e instanceof GmailError && e.status === 404)) throw e;
    }
  }
  const more = !!next || backfill;
  backfill = backfill && !!next;
  await ctx.runMutation(internal.receiptSync.advance, {
    mailbox,
    revision,
    labelId: label,
    historyId,
    pageToken: next,
    backfill,
    more,
  });
}

export const sync = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    const json = process.env.RECEIPT_GMAIL_CREDENTIALS;
    if (!json) return;
    const config: Credentials = JSON.parse(json);
    const old = await ctx.runQuery(internal.receiptSync.checkpoint, { mailbox: config.mailbox });
    try {
      await syncPage(ctx, config, old);
    } catch (e) {
      await ctx.runMutation(internal.receiptSync.failure, {
        mailbox: config.mailbox,
        revision: old?.revision ?? 0,
        error: e instanceof SyncError ? e.message : "Import interrupted. The next sync will retry.",
      });
    }
  },
});
