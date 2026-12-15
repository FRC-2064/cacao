/**
 * SHA-256 of a session secret. Web Crypto is available in the Convex runtime,
 * so no dependency is needed. The database never holds the secret itself.
 */
export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
