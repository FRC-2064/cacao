import { createWorker, OEM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import type { TextLine } from './redaction';

// Bundle every asset locally. No receipt data or recognition requests go to an OCR service.
export async function startScanner() {
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath, corePath, langPath: '/ocr', workerBlobURL: false, cacheMethod: 'none', errorHandler: () => {}
  });
  return {
    async lines(canvas: HTMLCanvasElement): Promise<TextLine[]> {
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      return (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p =>
        p.lines.map(({ text, bbox }) => ({ text, bbox }))
      ));
    },
    close: () => worker.terminate()
  };
}
