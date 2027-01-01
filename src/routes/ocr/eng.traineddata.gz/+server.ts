import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Tesseract requests this exact filename. Serve the bundled English model as a static asset.
export const prerender = true;

export async function GET() {
  const path = createRequire(import.meta.url).resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
  return new Response(new Uint8Array(await readFile(path)), {
    headers: { 'Content-Type': 'application/gzip' }
  });
}
