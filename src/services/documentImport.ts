import * as pdfjsLib from 'pdfjs-dist';
import {
  ALL_TIMEFRAME_ORDER,
  AnalysisData,
  CHART_PATTERN_PRESETS,
  DEFAULT_INSTRUMENTS_CONFIG,
  ImportBatchProvenance,
  ImportProfileType as ImportProfile,
  InstrumentsConfig,
  OverallBias,
  PlannedScenario,
  PriceLocation,
  RETAIL_INDICATOR_PRESETS,
  RetailStrategyEntry,
  TIMEFRAME_ORDER,
  TimeframeData,
  TimeframeId,
  TradingPair,
  TradingSession,
  WorkspaceVisibilityConfig,
  createEmptyTimeframeData,
  getEnabledInstrumentSymbols,
  getTimeframeDisplayLabel,
  normalizeWorkspaceVisibilityConfig,
} from '../types/journal';
import { deepClone } from '../utils/analysisUtils';

export const MAX_IMPORT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_IMPORT_PDF_PAGES = 15;
export const ALLOWED_IMPORT_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'] as const;

async function ensurePdfWorkerConfigured(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return false;
  }
  if (pdfjsLib?.GlobalWorkerOptions?.workerSrc) {
    return true;
  }
  try {
    const mod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    if (mod?.default && pdfjsLib?.GlobalWorkerOptions) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = mod.default;
      return true;
    }
  } catch {
    // Fallback below if worker asset cannot be loaded
  }
  return false;
}

if (typeof (Promise as any).try !== 'function') {
  (Promise as any).try = function promiseTry<T>(
    fn: (...args: any[]) => T | PromiseLike<T>,
    ...args: any[]
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      try {
        resolve(fn(...args));
      } catch (err) {
        reject(err);
      }
    });
  };
}

if (typeof (Uint8Array.prototype as any).toHex !== 'function') {
  Object.defineProperty(Uint8Array.prototype, 'toHex', {
    configurable: true,
    writable: true,
    value: function uint8ToHex(this: Uint8Array): string {
      let out = '';
      for (let i = 0; i < this.length; i++) {
        out += this[i].toString(16).padStart(2, '0');
      }
      return out;
    },
  });
}

export type ImportConfidence = 'high' | 'medium' | 'low';
export type ImportConflictMode = 'fill_empty' | 'replace' | 'skip';
export type ScenarioConflictAction = 'update_existing' | 'add_new' | 'skip';

export interface ProposedMetadataFields {
  pair?: { value: TradingPair; confidence: ImportConfidence; rawMatch: string; pageRef?: number };
  date?: { value: string; confidence: ImportConfidence; rawMatch: string; pageRef?: number };
  session?: { value: TradingSession; confidence: ImportConfidence; rawMatch: string; pageRef?: number };
  title?: { value: string; confidence: ImportConfidence; rawMatch: string; pageRef?: number };
  overallNotes?: { value: string; confidence: ImportConfidence; pageRef?: number };
}

export interface ProposedTimeframeUpdate {
  timeframe: TimeframeId;
  overallBias?: OverallBias;
  biasSpecific?: string;
  note?: string;
  priceLocation?: PriceLocation;
  swingDirection?: 'Bullish' | 'Bearish';
  internalDirection?: 'Bullish' | 'Bearish';
  fractalDirection?: 'Bullish' | 'Bearish';
  pmh?: string;
  pml?: string;
  pwh?: string;
  pwl?: string;
  pdh?: string;
  pdl?: string;
  confidence: ImportConfidence;
  uncertaintyReason?: string;
  pageRef?: number;
}

export interface ProposedScenarioItem {
  tempId: string;
  label: string;
  direction: 'Buy' | 'Sell' | '';
  description: string;
  entryConditions: string;
  invalidationConditions: string;
  confidence: ImportConfidence;
  uncertaintyReason?: string;
  pageRef?: number;
}

export interface ProposedRetailStrategyItem {
  tempId: string;
  type: 'chart_pattern' | 'indicator';
  presetKey: string;
  title: string;
  timeframe: TimeframeId;
  interpretation: 'Bullish' | 'Bearish' | 'Neutral' | '';
  configuration?: string;
  recordedValue?: string;
  signalOrCondition?: string;
  necklineOrTrigger?: string;
  keyZoneOrBoundary?: string;
  breakoutStatus?: string;
  notes: string;
  confidence: ImportConfidence;
  uncertaintyReason?: string;
  pageRef?: number;
}

export interface DocumentImportProposal {
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  fingerprintSha256: string;
  profile: ImportProfile;
  extractionMethod: 'pdf_text' | 'ocr_local' | 'external_multimodal';
  pageCount: number;
  rawText: string;
  metadata: ProposedMetadataFields;
  timeframes: Partial<Record<TimeframeId, ProposedTimeframeUpdate>>;
  scenarios: ProposedScenarioItem[];
  retailStrategies: ProposedRetailStrategyItem[];
  unmappedNotes: string[];
  warnings: string[];
}

export interface ImportScenarioResolution {
  include: boolean;
  action: ScenarioConflictAction;
  targetScenarioId?: string;
}

export interface ImportSelectionConfig {
  metadataMode: ImportConflictMode;
  selectedMetadataKeys: Array<keyof ProposedMetadataFields>;
  timeframeModes: Partial<Record<TimeframeId, ImportConflictMode>>;
  scenarioResolutions: Record<string, ImportScenarioResolution>;
  retailStrategyMode: 'add' | 'skip';
  selectedRetailTempIds: string[];
}

export interface ImportUndoRecord {
  id: string;
  createdAt: number;
  fileName: string;
  appliedFieldKeys: string[];
  metadataPatches: Array<{
    key: 'pair' | 'date' | 'session' | 'title' | 'overallNotes';
    beforeValue: any;
    afterValue: any;
  }>;
  timeframePatches: Array<{
    timeframe: TimeframeId;
    existedBefore: boolean;
    fieldPatches: Array<{
      field: keyof TimeframeData;
      beforeValue: any;
      afterValue: any;
    }>;
  }>;
  addedScenarioIds: string[];
  updatedScenarioPatches: Array<{
    id: string;
    beforeScenario: PlannedScenario;
    afterScenario: PlannedScenario;
  }>;
  addedRetailStrategyIds: string[];
  hiddenAppliedCount: number;
}

export interface ExternalMultimodalStatus {
  available: boolean;
  reason: string;
}

export function validateImportFile(file: { name: string; size: number; type?: string }): {
  valid: boolean;
  error?: string;
  kind?: 'pdf' | 'image';
} {
  const name = (file.name || '').trim();
  const lower = name.toLowerCase();
  const ext = ALLOWED_IMPORT_EXTENSIONS.find((e) => lower.endsWith(e));
  if (!ext) {
    return {
      valid: false,
      error: `Unsupported file type. Allowed formats: ${ALLOWED_IMPORT_EXTENSIONS.join(', ')}.`,
    };
  }
  if (!file.size || file.size <= 0) {
    return {
      valid: false,
      error: 'Selected file is empty (0 bytes).',
    };
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File size (${mb} MB) exceeds the 15 MB import limit.`,
    };
  }
  const kind = ext === '.pdf' || file.type === 'application/pdf' ? 'pdf' : 'image';
  return { valid: true, kind };
}

/**
 * Pure TypeScript SHA-256 fallback so non-secure/test environments always produce genuine SHA-256 hex digests.
 */
function sha256FallbackBytes(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(bufferOrBytes: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = bufferOrBytes instanceof Uint8Array ? bufferOrBytes : new Uint8Array(bufferOrBytes);
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fall back to pure JS SHA-256
  }
  return sha256FallbackBytes(bytes);
}

/**
 * Honest capability check for optional remote multimodal extraction.
 * ABMAX never bundles API secrets in the client build.
 */
export async function checkExternalMultimodalAvailability(): Promise<ExternalMultimodalStatus> {
  return {
    available: false,
    reason:
      'Client-only build: no external multimodal extraction service is configured, and ABMAX never ships private AI keys. Selectable PDF text extraction runs offline; image/scanned-PDF OCR downloads the English language model on first use and caches it locally.',
  };
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Document import cancelled by user.');
    err.name = 'AbortError';
    throw err;
  }
}

async function createLocalOcrWorker(
  signal?: AbortSignal,
  onProgress?: (pct: number, message: string) => void
): Promise<{ worker: any; cleanupAbort: () => void }> {
  throwIfAborted(signal);

  let worker: any = null;
  let abortListener: (() => void) | null = null;
  try {
    const Tesseract = await import('tesseract.js');
    const createWorkerFn =
      (Tesseract as any).createWorker || (Tesseract as any).default?.createWorker;
    if (typeof createWorkerFn !== 'function') {
      throw new Error('Local OCR engine could not be initialized.');
    }
    worker = await createWorkerFn('eng', 1, {
      logger: (m: any) => {
        if (m?.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.(Math.round(m.progress * 100), 'Running local OCR…');
        }
      },
    });
  } catch (err: any) {
    throwIfAborted(signal);
    const msg = String(err?.message || err || '');
    if (/fetch|network|failed to load|import|load/i.test(msg)) {
      throw new Error(
        'Local OCR could not load its English language model on first use. Connect to the internet for initial OCR model download and try again.'
      );
    }
    throw new Error(`Local OCR initialization failed: ${msg || 'unknown error'}`);
  }

  if (signal) {
    abortListener = () => {
      worker?.terminate?.().catch(() => {});
    };
    if (signal.aborted) {
      await worker?.terminate?.().catch(() => {});
      throwIfAborted(signal);
    }
    signal.addEventListener('abort', abortListener, { once: true });
  }

  const cleanupAbort = () => {
    if (signal && abortListener) {
      signal.removeEventListener('abort', abortListener);
    }
  };

  return { worker, cleanupAbort };
}

async function runOcrOnImageSource(
  source: string | HTMLCanvasElement | Blob,
  signal?: AbortSignal,
  onProgress?: (pct: number, message: string) => void
): Promise<string> {
  const { worker, cleanupAbort } = await createLocalOcrWorker(signal, onProgress);
  try {
    throwIfAborted(signal);
    const result = await worker.recognize(source);
    throwIfAborted(signal);
    return (result?.data?.text || '').trim();
  } finally {
    cleanupAbort();
    await worker?.terminate?.().catch(() => {});
  }
}

export async function extractDocumentContent(
  file: File | { name: string; size: number; type?: string; arrayBuffer: () => Promise<ArrayBuffer> },
  options?: {
    signal?: AbortSignal;
    onProgress?: (pct: number, message: string) => void;
    ocrOverrideFn?: (pageIndex: number) => Promise<string>;
  }
): Promise<{
  rawText: string;
  pageTexts: string[];
  pageCount: number;
  extractionMethod: 'pdf_text' | 'ocr_local';
  fingerprintSha256: string;
  warnings: string[];
}> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;

  const validation = validateImportFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid import file.');
  }

  throwIfAborted(signal);
  onProgress?.(5, 'Validating file and computing SHA-256 fingerprint…');

  const arrayBuf = await file.arrayBuffer();
  throwIfAborted(signal);
  const uint8 = new Uint8Array(arrayBuf);
  const fingerprintSha256 = await computeSha256Hex(uint8);

  if (validation.kind === 'image') {
    onProgress?.(20, 'Preparing image for local OCR…');
    if (options?.ocrOverrideFn) {
      const txt = (await options.ocrOverrideFn(1)).trim();
      if (!txt) throw new Error('No readable text detected in this image.');
      return {
        rawText: txt,
        pageTexts: [txt],
        pageCount: 1,
        extractionMethod: 'ocr_local',
        fingerprintSha256,
        warnings: ['Extracted via local OCR; inspect mapped values carefully before applying.'],
      };
    }
    const blob =
      file instanceof Blob ? file : new Blob([uint8], { type: file.type || 'image/png' });
    const ocrText = await runOcrOnImageSource(blob, signal, onProgress);
    if (!ocrText || ocrText.replace(/\s+/g, '').length < 4) {
      throw new Error(
        'No readable text could be extracted from this image. Try a sharper screenshot or higher resolution export.'
      );
    }
    onProgress?.(100, 'OCR complete.');
    return {
      rawText: ocrText,
      pageTexts: [ocrText],
      pageCount: 1,
      extractionMethod: 'ocr_local',
      fingerprintSha256,
      warnings: ['Extracted via local OCR; inspect mapped values carefully before applying.'],
    };
  }

  // PDF Path
  onProgress?.(15, 'Loading PDF document…');
  const hasWorkerSupport = await ensurePdfWorkerConfigured();

  let pdfDoc: any;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: uint8.slice(),
      disableWorker: !hasWorkerSupport,
      verbosity: 0,
    } as any);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          loadingTask.destroy?.().catch(() => {});
        },
        { once: true }
      );
    }
    pdfDoc = await loadingTask.promise;
  } catch (err: any) {
    throwIfAborted(signal);
    const msg = String(err?.message || err || '');
    if (/password/i.test(msg)) {
      throw new Error(
        'This PDF is password-protected or encrypted. Export an unlocked PDF and try again.'
      );
    }
    throw new Error(`Could not read PDF file: ${msg || 'corrupted or unsupported PDF structure.'}`);
  }

  throwIfAborted(signal);
  const pageCount = Number(pdfDoc.numPages || 0);
  if (pageCount <= 0) {
    throw new Error('This PDF contains zero readable pages.');
  }
  if (pageCount > MAX_IMPORT_PDF_PAGES) {
    await pdfDoc.destroy?.().catch(() => {});
    throw new Error(
      `PDF has ${pageCount} pages, which exceeds the ${MAX_IMPORT_PDF_PAGES}-page safety limit.`
    );
  }

  const pageTexts: string[] = [];
  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    throwIfAborted(signal);
    onProgress?.(
      15 + Math.round((pageNum / pageCount) * 50),
      `Extracting PDF text (page ${pageNum}/${pageCount})…`
    );
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;
    for (const item of textContent.items || []) {
      const str = typeof item.str === 'string' ? item.str : '';
      const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine = currentLine ? `${currentLine} ${str}` : str;
      }
      if (item.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
      }
      lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
    pageTexts.push(lines.join('\n').trim());
  }

  const combinedText = pageTexts.filter(Boolean).join('\n\n').trim();
  const meaningfulChars = combinedText.replace(/\s+/g, '').length;

  // Threshold: if < 40 meaningful chars across whole PDF, fall back to local OCR
  if (meaningfulChars < 40) {
    const warnings: string[] = [
      'PDF contains little or no selectable text; falling back to local OCR across pages.',
    ];
    const ocrPages: string[] = [];
    let sharedWorkerBundle: { worker: any; cleanupAbort: () => void } | null = null;

    try {
      for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
        throwIfAborted(signal);
        onProgress?.(
          65 + Math.round((pageNum / pageCount) * 32),
          `Running OCR on scanned PDF page ${pageNum}/${pageCount}…`
        );
        if (options?.ocrOverrideFn) {
          const txt = (await options.ocrOverrideFn(pageNum)).trim();
          if (txt) ocrPages.push(txt);
          continue;
        }
        if (typeof document === 'undefined') continue;
        if (!sharedWorkerBundle) {
          sharedWorkerBundle = await createLocalOcrWorker(signal);
        }
        try {
          const page = await pdfDoc.getPage(pageNum);
          const viewport = page.getViewport({ scale: 1.75 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          await page.render({ canvas, canvasContext: ctx, viewport } as any).promise;
          throwIfAborted(signal);
          const result = await sharedWorkerBundle.worker.recognize(canvas);
          throwIfAborted(signal);
          const txt = (result?.data?.text || '').trim();
          if (txt) ocrPages.push(txt);
        } catch (pageErr: any) {
          if (pageErr?.name === 'AbortError' || signal?.aborted) {
            throwIfAborted(signal);
          }
          warnings.push(
            `Skipped OCR on page ${pageNum}: ${pageErr?.message || 'unable to render page'}`
          );
        }
      }
    } finally {
      if (sharedWorkerBundle) {
        sharedWorkerBundle.cleanupAbort();
        await sharedWorkerBundle.worker?.terminate?.().catch(() => {});
      }
      await pdfDoc.destroy?.().catch(() => {});
    }
    const ocrCombined = ocrPages.filter(Boolean).join('\n\n').trim();
    if (!ocrCombined || ocrCombined.replace(/\s+/g, '').length < 10) {
      throw new Error(
        'No readable text detected in this PDF even after local OCR. Try exporting a clearer PDF or cropped image.'
      );
    }
    onProgress?.(100, 'PDF OCR extraction complete.');
    return {
      rawText: ocrCombined,
      pageTexts: ocrPages,
      pageCount,
      extractionMethod: 'ocr_local',
      fingerprintSha256,
      warnings,
    };
  }

  await pdfDoc.destroy?.().catch(() => {});
  onProgress?.(100, 'PDF text extraction complete.');
  return {
    rawText: combinedText,
    pageTexts,
    pageCount,
    extractionMethod: 'pdf_text',
    fingerprintSha256,
    warnings: [],
  };
}

/**
 * Strictly disambiguates all 23 TimeframeIds so '1M' (1 minute) never collides with Monthly ('Monthly' / '1MO')
 * or '3MO' vs '3MIN'. Order of checks matters: check longer/explicit month tokens before short minute tokens.
 */
export function detectTimeframeToken(text: string): {
  timeframe: TimeframeId;
  explicitMinOrMo: boolean;
} | null {
  const s = (text || '').trim();
  if (!s) return null;

  const patterns: Array<{ tf: TimeframeId; regex: RegExp; explicit: boolean }> = [
    // Monthly vs 1M first: check MO / Month / Monthly strictly
    { tf: '6MO', regex: /\b6\s*(?:mo|mos|month|months)\b/i, explicit: true },
    { tf: '3MO', regex: /\b3\s*(?:mo|mos|month|months)\b|\bquarterly\b/i, explicit: true },
    { tf: 'Monthly', regex: /\bmonthly\b|\b1\s*(?:mo|month)\b|\bmn1?\b/i, explicit: true },
    { tf: '1Y', regex: /\b1\s*(?:y|yr|year)\b|\byearly\b/i, explicit: true },
    { tf: '2W', regex: /\b2\s*(?:w|wk|week|weeks)\b/i, explicit: true },
    { tf: 'Weekly', regex: /\bweekly\b|\b1\s*(?:w|wk|week)\b|\bw1\b/i, explicit: true },
    { tf: '3D', regex: /\b3\s*(?:d|day|days)\b/i, explicit: true },
    { tf: 'Daily', regex: /\bdaily\b|\b1\s*(?:d|day)\b|\bd1\b/i, explicit: true },
    // Hours
    { tf: '12H', regex: /\b12\s*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '8H', regex: /\b8\s*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '6H', regex: /\b6\s*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '4H', regex: /\b4\s*(?:h|hr|hrs|hour|hours)\b|\bh4\b/i, explicit: true },
    { tf: '3H', regex: /\b3\s*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '2H', regex: /\b2\s*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '1H', regex: /\b1\s*(?:h|hr|hrs|hour|hours)\b|\bh1\b/i, explicit: true },
    // Minutes (descending length / explicit)
    { tf: '45MIN', regex: /\b45\s*(?:min|mins|minute|minutes|m)\b|\bm45\b/i, explicit: true },
    { tf: '30MIN', regex: /\b30\s*(?:min|mins|minute|minutes|m)\b|\bm30\b/i, explicit: true },
    { tf: '15M', regex: /\b15\s*(?:min|mins|minute|minutes|m)\b|\bm15\b/i, explicit: true },
    { tf: '10MIN', regex: /\b10\s*(?:min|mins|minute|minutes|m)\b|\bm10\b/i, explicit: true },
    { tf: '5M', regex: /\b5\s*(?:min|mins|minute|minutes|m)\b|\bm5\b/i, explicit: true },
    { tf: '3MIN', regex: /\b3\s*(?:min|mins|minute|minutes|m(?!o))\b|\bm3\b/i, explicit: true },
    { tf: '2MIN', regex: /\b2\s*(?:min|mins|minute|minutes|m)\b|\bm2\b/i, explicit: true },
    // Strict 1M: negative lookahead prevents matching '1MO' or '1month'
    { tf: '1M', regex: /\b1\s*(?:min|mins|minute|minutes)\b|\b1m\b(?!o)|\bm1\b|\b1M\s*\(1\s*min\)/i, explicit: true },
  ];

  for (const p of patterns) {
    if (p.regex.test(s)) {
      return { timeframe: p.tf, explicitMinOrMo: p.explicit };
    }
  }
  return null;
}

function parseBiasToken(text: string): OverallBias {
  if (/\b(?:bullish|long bias|uptrend|bull)\b/i.test(text)) return 'Bullish';
  if (/\b(?:bearish|short bias|downtrend|bear)\b/i.test(text)) return 'Bearish';
  if (/\b(?:neutral|ranging|sideways|consolidation)\b/i.test(text)) return 'Neutral';
  return '';
}

function parsePriceLocationToken(text: string): PriceLocation {
  if (/\bdiscount\b/i.test(text)) return 'Discount';
  if (/\bpremium\b/i.test(text)) return 'Premium';
  if (/\bequilibrium\b/i.test(text)) return 'Equilibrium';
  return '';
}

function parseSessionToken(text: string): TradingSession | null {
  if (/\b(?:ny\s*am|new\s*york\s*am)\b/i.test(text)) return 'NY AM';
  if (/\b(?:ny\s*pm|new\s*york\s*pm)\b/i.test(text)) return 'NY PM';
  if (/\blondon\b/i.test(text)) return 'London';
  if (/\basia(?:n)?\b/i.test(text)) return 'Asian';
  return null;
}

function normalizeDateToken(raw: string): string | null {
  const iso = raw.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso) {
    const m = iso[2].padStart(2, '0');
    const d = iso[3].padStart(2, '0');
    return `${iso[1]}-${m}-${d}`;
  }
  return null;
}

export function parseExtractedTextToProposal(params: {
  rawText: string;
  pageTexts?: string[];
  pageCount: number;
  extractionMethod: 'pdf_text' | 'ocr_local' | 'external_multimodal';
  profile: ImportProfile;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  fingerprintSha256: string;
  instrumentsConfig?: InstrumentsConfig;
  warnings?: string[];
}): DocumentImportProposal {
  const {
    rawText,
    pageTexts,
    pageCount,
    extractionMethod,
    profile,
    fileName,
    fileType,
    fileSizeBytes,
    fingerprintSha256,
    instrumentsConfig = DEFAULT_INSTRUMENTS_CONFIG,
    warnings = [],
  } = params;

  const baseConfidence: ImportConfidence = extractionMethod === 'pdf_text' ? 'high' : 'medium';
  const knownSymbols = Array.from(
    new Set([
      ...getEnabledInstrumentSymbols(instrumentsConfig),
      'XAUUSD',
      'EURUSD',
      'GBPUSD',
      'USDJPY',
      'GBPJPY',
      'AUDUSD',
      'USDCAD',
      'USDCHF',
      'EURJPY',
      'NAS100',
      'US30',
      'SPX500',
      'BTCUSD',
      'ETHUSD',
    ])
  );

  const pages =
    pageTexts && pageTexts.length > 0 ? pageTexts : [rawText];

  const metadata: ProposedMetadataFields = {};
  const timeframes: Partial<Record<TimeframeId, ProposedTimeframeUpdate>> = {};
  const scenarios: ProposedScenarioItem[] = [];
  const retailStrategies: ProposedRetailStrategyItem[] = [];
  const unmappedNotes: string[] = [];

  let activeTf: TimeframeId | null = null;
  let activeScenarioIdx: number | null = null;
  let inOverallNotesBlock = false;
  const overallNotesLines: string[] = [];

  const ensureTfEntry = (tf: TimeframeId, pageRef: number): ProposedTimeframeUpdate => {
    if (!timeframes[tf]) {
      timeframes[tf] = {
        timeframe: tf,
        confidence: baseConfidence,
        pageRef,
      };
    }
    return timeframes[tf]!;
  };

  pages.forEach((pageContent, pIdx) => {
    const pageRef = pIdx + 1;
    const rawLines = (pageContent || '').split(/\r?\n/);

    for (const rawLine of rawLines) {
      const line = rawLine.replace(/\s+/g, ' ').trim();
      if (!line) continue;

      let consumed = false;

      // 1. Metadata: Title, Pair, Date, Session
      const titleMatch = line.match(/^(?:Report\s*)?Title\s*:\s*(.+)$/i);
      if (titleMatch && !metadata.title) {
        metadata.title = {
          value: titleMatch[1].trim(),
          confidence: baseConfidence,
          rawMatch: line,
          pageRef,
        };
        consumed = true;
      }

      if (!metadata.pair) {
        const pairLabelMatch = line.match(/^(?:Pair|Instrument|Symbol|Asset)\s*:\s*([A-Z0-9/_-]{3,16})/i);
        const upperLine = line.toUpperCase();
        const foundSymbol = pairLabelMatch
          ? pairLabelMatch[1].replace(/[^A-Z0-9]/g, '')
          : knownSymbols.find((sym) => new RegExp(`\\b${sym}\\b`, 'i').test(upperLine));
        if (foundSymbol) {
          metadata.pair = {
            value: foundSymbol,
            confidence: pairLabelMatch ? baseConfidence : 'medium',
            rawMatch: line,
            pageRef,
          };
          if (pairLabelMatch) consumed = true;
        }
      }

      if (!metadata.date) {
        const dateVal = normalizeDateToken(line);
        if (dateVal) {
          metadata.date = {
            value: dateVal,
            confidence: /^(?:Analysis\s*)?Date\s*:/i.test(line) ? baseConfidence : 'medium',
            rawMatch: line,
            pageRef,
          };
          if (/^(?:Analysis\s*)?Date\s*:/i.test(line)) consumed = true;
        }
      }

      if (!metadata.session) {
        const sessExplicit = /^(?:Trading\s*)?Session\s*:/i.test(line);
        const sessToken = parseSessionToken(line);
        if (sessToken && (sessExplicit || line.length < 48)) {
          metadata.session = {
            value: sessToken,
            confidence: sessExplicit ? baseConfidence : 'medium',
            rawMatch: line,
            pageRef,
          };
          if (sessExplicit) consumed = true;
        }
      }

      // 2. Overall Notes section heading
      if (/^Overall\s*Notes?\s*:?/i.test(line)) {
        inOverallNotesBlock = true;
        activeScenarioIdx = null;
        activeTf = null;
        const afterColon = line.replace(/^Overall\s*Notes?\s*:?\s*/i, '').trim();
        if (afterColon) overallNotesLines.push(afterColon);
        consumed = true;
        continue;
      }

      // 3. Planned Scenario block start
      const scenarioHeadMatch = line.match(
        /^(?:Planned\s*)?(?:Scenario|Plan|Setup)\s*([A-Z0-9]+)?\s*(?:\[(Buy|Sell)\]|\((Buy|Sell)\))?\s*[:-]?\s*(.*)$/i
      );
      if (
        scenarioHeadMatch &&
        !/^Scenarios?\s*\(\d+\)/i.test(line) &&
        !/^Planned\s*Scenarios?$/i.test(line)
      ) {
        inOverallNotesBlock = false;
        activeTf = null;
        const numOrCode = scenarioHeadMatch[1] || String(scenarios.length + 1);
        const dirRaw = scenarioHeadMatch[2] || scenarioHeadMatch[3] || '';
        const tail = (scenarioHeadMatch[4] || '').trim();
        const dirFromTail: 'Buy' | 'Sell' | '' =
          dirRaw.toLowerCase() === 'buy'
            ? 'Buy'
            : dirRaw.toLowerCase() === 'sell'
            ? 'Sell'
            : /\b(?:buy|long)\b/i.test(tail) && !/\b(?:sell|short)\b/i.test(tail)
            ? 'Buy'
            : /\b(?:sell|short)\b/i.test(tail) && !/\b(?:buy|long)\b/i.test(tail)
            ? 'Sell'
            : '';

        scenarios.push({
          tempId: `imp_sc_${scenarios.length + 1}`,
          label: `Scenario ${numOrCode}`,
          direction: dirFromTail,
          description: tail,
          entryConditions: '',
          invalidationConditions: '',
          confidence: baseConfidence,
          pageRef,
        });
        activeScenarioIdx = scenarios.length - 1;
        continue;
      }

      // 4. Scenario detail lines if currently inside a Scenario block
      if (activeScenarioIdx !== null) {
        const sc = scenarios[activeScenarioIdx];
        const entryMatch = line.match(/^(?:Entry(?:\s*Rules|\s*Conditions|\s*Trigger)?|Trigger)\s*:\s*(.+)$/i);
        const invMatch = line.match(/^(?:Invalidation(?:\s*Conditions|\s*Rules)?|Stop\s*Thesis)\s*:\s*(.+)$/i);
        const descMatch = line.match(/^(?:Description|Thesis|Summary)\s*:\s*(.+)$/i);
        if (entryMatch) {
          sc.entryConditions = sc.entryConditions
            ? `${sc.entryConditions}\n${entryMatch[1].trim()}`
            : entryMatch[1].trim();
          continue;
        }
        if (invMatch) {
          sc.invalidationConditions = sc.invalidationConditions
            ? `${sc.invalidationConditions}\n${invMatch[1].trim()}`
            : invMatch[1].trim();
          continue;
        }
        if (descMatch) {
          sc.description = sc.description
            ? `${sc.description}\n${descMatch[1].trim()}`
            : descMatch[1].trim();
          continue;
        }
      }

      // 5. Higher-timeframe OHLC prev levels (Monthly/Weekly/Daily ONLY)
      const pmhMatch = line.match(/\bPMH\s*[:=]\s*([0-9][0-9.,]*)/i);
      const pmlMatch = line.match(/\bPML\s*[:=]\s*([0-9][0-9.,]*)/i);
      const pwhMatch = line.match(/\bPWH\s*[:=]\s*([0-9][0-9.,]*)/i);
      const pwlMatch = line.match(/\bPWL\s*[:=]\s*([0-9][0-9.,]*)/i);
      const pdhMatch = line.match(/\bPDH\s*[:=]\s*([0-9][0-9.,]*)/i);
      const pdlMatch = line.match(/\bPDL\s*[:=]\s*([0-9][0-9.,]*)/i);

      if (pmhMatch || pmlMatch) {
        const entry = ensureTfEntry('Monthly', pageRef);
        if (pmhMatch) entry.pmh = pmhMatch[1];
        if (pmlMatch) entry.pml = pmlMatch[1];
        consumed = true;
      }
      if (pwhMatch || pwlMatch) {
        const entry = ensureTfEntry('Weekly', pageRef);
        if (pwhMatch) entry.pwh = pwhMatch[1];
        if (pwlMatch) entry.pwl = pwlMatch[1];
        consumed = true;
      }
      if (pdhMatch || pdlMatch) {
        const entry = ensureTfEntry('Daily', pageRef);
        if (pdhMatch) entry.pdh = pdhMatch[1];
        if (pdlMatch) entry.pdl = pdlMatch[1];
        consumed = true;
      }

      // 6. Retail Strategy detection (Chart patterns & Indicators)
      const matchedPattern = CHART_PATTERN_PRESETS.find(
        (preset) => preset !== 'Custom' && new RegExp(`\\b${preset.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`, 'i').test(line)
      );
      const matchedIndicator = RETAIL_INDICATOR_PRESETS.find((preset) => {
        if (preset === 'Custom') return false;
        if (preset === 'Moving Average / EMA / SMA') {
          return /\b(?:Moving Average|EMA|SMA)\b/i.test(line);
        }
        return new RegExp(`\\b${preset.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`, 'i').test(line);
      });

      const detectLineTf = detectTimeframeToken(line);
      if (matchedPattern || (matchedIndicator && (profile === 'retail_strategy' || /\b(?:RSI|MACD|EMA|SMA|VWAP|ATR|ADX|Bollinger|Stochastic)\b/i.test(line)))) {
        const isPattern = Boolean(matchedPattern);
        const tf = detectLineTf?.timeframe || activeTf || '4H';
        const interp = parseBiasToken(line);
        let recordedVal: string | undefined;
        let configVal: string | undefined;

        if (!isPattern) {
          // Strict non-fabrication: capture indicator value ONLY if explicitly present after delimiter or =
          const valMatch = line.match(
            /(?:value|reading|=|:)\s*(-?\d+(?:\.\d+)?(?:\s*\/\s*-?\d+(?:\.\d+)?)?)/i
          );
          if (valMatch) {
            recordedVal = valMatch[1].trim();
          }
          const cfgMatch = line.match(/\(([^)]{1,24})\)/);
          if (cfgMatch && /\d/.test(cfgMatch[1])) {
            configVal = cfgMatch[1].trim();
          }
        }

        const uncertainty =
          profile === 'market_structure' && !isPattern
            ? 'Indicator observation detected under Market Structure profile — confirm before applying.'
            : !isPattern && !recordedVal
            ? 'Indicator reading not present in source; Recorded Value will remain blank.'
            : undefined;

        retailStrategies.push({
          tempId: `imp_rs_${retailStrategies.length + 1}`,
          type: isPattern ? 'chart_pattern' : 'indicator',
          presetKey: isPattern ? matchedPattern! : matchedIndicator!,
          title: isPattern ? matchedPattern! : matchedIndicator!,
          timeframe: tf,
          interpretation: interp === 'Bullish' || interp === 'Bearish' || interp === 'Neutral' ? interp : '',
          configuration: configVal,
          recordedValue: recordedVal,
          notes: line,
          confidence:
            profile === 'retail_strategy' && extractionMethod === 'pdf_text' ? 'high' : 'medium',
          uncertaintyReason: uncertainty,
          pageRef,
        });
        consumed = true;
      }

      // 7. Timeframe Header or Line
      const startsWithTf = detectTimeframeToken(line.split(/[:|\-–—]/)[0] || '');
      const lineTf = startsWithTf || (line.length <= 90 ? detectLineTf : null);
      if (lineTf && !matchedPattern) {
        inOverallNotesBlock = false;
        activeScenarioIdx = null;
        activeTf = lineTf.timeframe;
        const entry = ensureTfEntry(lineTf.timeframe, pageRef);
        const bias = parseBiasToken(line);
        if (bias && !entry.overallBias) {
          entry.overallBias = bias;
        }
        const loc = parsePriceLocationToken(line);
        if (loc && !entry.priceLocation) {
          entry.priceLocation = loc;
        }
        if (lineTf.timeframe === '1M' && /\bmonthly\b/i.test(line)) {
          entry.uncertaintyReason =
            'Line mentioned both 1M and Monthly wording; verify minute vs monthly timeframe mapping.';
          entry.confidence = 'low';
        }
        const remainder = line
          .replace(/^[^:|\-–—]{1,24}[:|\-–—]\s*/i, '')
          .trim();
        if (remainder && remainder !== line && remainder.length > 3) {
          entry.note = entry.note ? `${entry.note}\n${remainder}` : remainder;
        }
        consumed = true;
        continue;
      }

      // 8. Detail line within an active Timeframe section
      if (activeTf && !inOverallNotesBlock && activeScenarioIdx === null && !consumed) {
        const entry = ensureTfEntry(activeTf, pageRef);
        const biasExplicit = line.match(/^(?:Overall\s*)?Bias\s*:\s*(.+)$/i);
        if (biasExplicit) {
          const parsedB = parseBiasToken(biasExplicit[1]);
          if (parsedB) {
            entry.overallBias = parsedB;
          } else {
            entry.biasSpecific = biasExplicit[1].trim();
          }
          consumed = true;
        }
        const locExplicit = line.match(/^Price\s*Location\s*:\s*(.+)$/i);
        if (locExplicit) {
          const parsedLoc = parsePriceLocationToken(locExplicit[1]);
          if (parsedLoc) entry.priceLocation = parsedLoc;
          consumed = true;
        }
        const swingMatch = line.match(/^Swing(?:\s*Structure)?\s*:\s*(.+)$/i);
        if (swingMatch) {
          const b = parseBiasToken(swingMatch[1]);
          if (b === 'Bullish' || b === 'Bearish') entry.swingDirection = b;
          consumed = true;
        }
        const internalMatch = line.match(/^Internal(?:\s*Structure)?\s*:\s*(.+)$/i);
        if (internalMatch) {
          const b = parseBiasToken(internalMatch[1]);
          if (b === 'Bullish' || b === 'Bearish') entry.internalDirection = b;
          consumed = true;
        }
        const noteMatch = line.match(/^(?:Note|Notes|Summary|Commentary)\s*:\s*(.+)$/i);
        if (noteMatch) {
          entry.note = entry.note ? `${entry.note}\n${noteMatch[1].trim()}` : noteMatch[1].trim();
          consumed = true;
        }
      }

      if (inOverallNotesBlock && !consumed) {
        overallNotesLines.push(line);
        consumed = true;
      }

      if (!consumed) {
        // Ignore pure decorative separator or page header noise
        if (/^[-=_•*]{3,}$/.test(line) || /^Page\s+\d+\s+of\s+\d+$/i.test(line)) {
          continue;
        }
        unmappedNotes.push(`[Page ${pageRef}] ${line}`);
      }
    }
  });

  if (overallNotesLines.length > 0) {
    metadata.overallNotes = {
      value: overallNotesLines.join('\n').trim(),
      confidence: baseConfidence,
      pageRef: 1,
    };
  }

  return {
    fileName,
    fileType,
    fileSizeBytes,
    fingerprintSha256,
    profile,
    extractionMethod,
    pageCount,
    rawText,
    metadata,
    timeframes,
    scenarios,
    retailStrategies,
    unmappedNotes,
    warnings,
  };
}

export function buildDefaultImportSelection(
  proposal: DocumentImportProposal,
  currentDraft: AnalysisData
): ImportSelectionConfig {
  const selectedMetadataKeys: Array<keyof ProposedMetadataFields> = [];
  (['pair', 'date', 'session', 'title', 'overallNotes'] as const).forEach((k) => {
    if (proposal.metadata[k]) selectedMetadataKeys.push(k);
  });

  const timeframeModes: Partial<Record<TimeframeId, ImportConflictMode>> = {};
  (Object.keys(proposal.timeframes) as TimeframeId[]).forEach((tf) => {
    timeframeModes[tf] = 'fill_empty';
  });

  const scenarioResolutions: Record<string, ImportScenarioResolution> = {};
  const existingScenarios = currentDraft.scenarios || [];
  proposal.scenarios.forEach((sc) => {
    const normalizedProposedLabel = sc.label.trim().toLowerCase();
    const matched = existingScenarios.find(
      (ex) => (ex.label || '').trim().toLowerCase() === normalizedProposedLabel
    );
    scenarioResolutions[sc.tempId] = matched
      ? { include: true, action: 'update_existing', targetScenarioId: matched.id }
      : { include: true, action: 'add_new' };
  });

  return {
    metadataMode: 'fill_empty',
    selectedMetadataKeys,
    timeframeModes,
    scenarioResolutions,
    retailStrategyMode: proposal.retailStrategies.length > 0 ? 'add' : 'skip',
    selectedRetailTempIds: proposal.retailStrategies.map((r) => r.tempId),
  };
}

export function countHiddenImportedTargets(
  proposal: DocumentImportProposal,
  selection: ImportSelectionConfig,
  visibilityConfig?: WorkspaceVisibilityConfig | null
): {
  hiddenTimeframes: TimeframeId[];
  retailSectionHidden: boolean;
  totalHiddenTargets: number;
} {
  const vis = normalizeWorkspaceVisibilityConfig(visibilityConfig);
  const hiddenTimeframes: TimeframeId[] = [];
  (Object.keys(selection.timeframeModes) as TimeframeId[]).forEach((tf) => {
    if (selection.timeframeModes[tf] === 'skip') return;
    if (!proposal.timeframes[tf]) return;
    if (vis.timeframes[tf] !== true) {
      hiddenTimeframes.push(tf);
    }
  });

  const retailSelected =
    selection.retailStrategyMode === 'add' && selection.selectedRetailTempIds.length > 0;
  const retailSectionHidden = retailSelected && vis.otherSections?.retailStrategy === false;

  return {
    hiddenTimeframes,
    retailSectionHidden,
    totalHiddenTargets: hiddenTimeframes.length + (retailSectionHidden ? 1 : 0),
  };
}

function isEmptyString(v: unknown): boolean {
  return typeof v !== 'string' || v.trim().length === 0;
}

export function applyImportProposalToDraft(
  currentDraft: AnalysisData,
  proposal: DocumentImportProposal,
  selection: ImportSelectionConfig,
  visibilityConfig?: WorkspaceVisibilityConfig | null
): {
  nextDraft: AnalysisData;
  undoRecord: ImportUndoRecord;
  appliedFieldKeys: string[];
  skippedSections: string[];
  hiddenAppliedCount: number;
} {
  const now = Date.now();
  const nextDraft = deepClone(currentDraft);
  nextDraft.timeframes = { ...(nextDraft.timeframes || {}) };
  nextDraft.scenarios = [...(nextDraft.scenarios || [])];
  nextDraft.retailStrategies = [...(nextDraft.retailStrategies || [])];
  nextDraft.updatedAt = now;

  const appliedFieldKeys: string[] = [];
  const skippedSections: string[] = [];
  const metadataPatches: ImportUndoRecord['metadataPatches'] = [];
  const timeframePatches: ImportUndoRecord['timeframePatches'] = [];
  const addedScenarioIds: string[] = [];
  const updatedScenarioPatches: ImportUndoRecord['updatedScenarioPatches'] = [];
  const addedRetailStrategyIds: string[] = [];

  // 1. Metadata
  if (selection.metadataMode === 'skip') {
    if (Object.keys(proposal.metadata).length > 0) skippedSections.push('metadata');
  } else {
    for (const key of selection.selectedMetadataKeys) {
      const propField = proposal.metadata[key];
      if (!propField) continue;
      const beforeVal = (nextDraft as any)[key];
      const shouldWrite =
        selection.metadataMode === 'replace' ||
        isEmptyString(beforeVal) ||
        (key === 'pair' && beforeVal === 'XAUUSD' && propField.value !== 'XAUUSD');
      if (shouldWrite && propField.value !== beforeVal) {
        (nextDraft as any)[key] = propField.value;
        metadataPatches.push({ key, beforeValue: beforeVal, afterValue: propField.value });
        appliedFieldKeys.push(`metadata.${key}`);
      }
    }
  }

  // 2. Timeframes (preserves hidden/extended timeframes losslessly without flipping settings!)
  const vis = normalizeWorkspaceVisibilityConfig(visibilityConfig ?? nextDraft.visibilityConfig);
  let hiddenAppliedCount = 0;

  for (const tf of ALL_TIMEFRAME_ORDER) {
    const proposedTf = proposal.timeframes[tf];
    if (!proposedTf) continue;
    const mode = selection.timeframeModes[tf] || 'skip';
    if (mode === 'skip') {
      skippedSections.push(`timeframe.${tf}`);
      continue;
    }

    const existedBefore = Boolean(nextDraft.timeframes[tf]);
    const currentTf: TimeframeData = nextDraft.timeframes[tf]
      ? deepClone(nextDraft.timeframes[tf]!)
      : createEmptyTimeframeData(tf);

    const fieldPatches: ImportUndoRecord['timeframePatches'][number]['fieldPatches'] = [];

    const tryApplyScalar = <K extends keyof TimeframeData>(field: K, val: TimeframeData[K] | undefined) => {
      if (val === undefined || val === '' || val === null) return;
      const beforeVal = currentTf[field];
      const canWrite = mode === 'replace' || isEmptyString(beforeVal);
      if (canWrite && beforeVal !== val) {
        currentTf[field] = val as TimeframeData[K];
        fieldPatches.push({ field, beforeValue: beforeVal, afterValue: val as TimeframeData[K] });
        appliedFieldKeys.push(`timeframes.${tf}.${String(field)}`);
      }
    };

    tryApplyScalar('overallBias', proposedTf.overallBias as OverallBias);
    tryApplyScalar('biasSpecific', proposedTf.biasSpecific);
    tryApplyScalar('note', proposedTf.note);
    if (tf === 'Monthly') {
      tryApplyScalar('pmh', proposedTf.pmh);
      tryApplyScalar('pml', proposedTf.pml);
    } else if (tf === 'Weekly') {
      tryApplyScalar('pwh', proposedTf.pwh);
      tryApplyScalar('pwl', proposedTf.pwl);
    } else if (tf === 'Daily') {
      tryApplyScalar('pdh', proposedTf.pdh);
      tryApplyScalar('pdl', proposedTf.pdl);
    }

    if (proposedTf.priceLocation) {
      const beforePl = deepClone(currentTf.priceLocation);
      if (mode === 'replace' || isEmptyString(beforePl?.location)) {
        const nextPl = { ...(beforePl || { location: '', levelRange: '' }), location: proposedTf.priceLocation };
        currentTf.priceLocation = nextPl;
        fieldPatches.push({ field: 'priceLocation', beforeValue: beforePl, afterValue: nextPl });
        appliedFieldKeys.push(`timeframes.${tf}.priceLocation`);
      }
    }

    if (proposedTf.swingDirection) {
      const beforeSwing = deepClone(currentTf.swing);
      if (mode === 'replace' || isEmptyString(beforeSwing?.direction)) {
        const nextSwing = { ...(beforeSwing || createEmptyTimeframeData(tf).swing), direction: proposedTf.swingDirection };
        currentTf.swing = nextSwing;
        fieldPatches.push({ field: 'swing', beforeValue: beforeSwing, afterValue: nextSwing });
        appliedFieldKeys.push(`timeframes.${tf}.swing`);
      }
    }

    if (proposedTf.internalDirection) {
      const beforeInternal = deepClone(currentTf.internal);
      if (mode === 'replace' || isEmptyString(beforeInternal?.direction)) {
        const nextInternal = {
          ...(beforeInternal || createEmptyTimeframeData(tf).internal),
          direction: proposedTf.internalDirection,
        };
        currentTf.internal = nextInternal;
        fieldPatches.push({ field: 'internal', beforeValue: beforeInternal, afterValue: nextInternal });
        appliedFieldKeys.push(`timeframes.${tf}.internal`);
      }
    }

    if (fieldPatches.length > 0) {
      nextDraft.timeframes[tf] = currentTf;
      timeframePatches.push({
        timeframe: tf,
        existedBefore,
        fieldPatches,
      });
      if (vis.timeframes[tf] !== true) {
        hiddenAppliedCount++;
      }
    }
  }

  // 3. Scenarios
  proposal.scenarios.forEach((sc, idx) => {
    const res = selection.scenarioResolutions[sc.tempId];
    if (!res || !res.include || res.action === 'skip') {
      skippedSections.push(`scenario.${sc.label}`);
      return;
    }

    if (res.action === 'update_existing' && res.targetScenarioId) {
      const existingIdx = nextDraft.scenarios!.findIndex((ex) => ex.id === res.targetScenarioId);
      if (existingIdx >= 0) {
        const beforeScenario = deepClone(nextDraft.scenarios![existingIdx]);
        const updatedScenario: PlannedScenario = {
          ...beforeScenario,
          label: sc.label || beforeScenario.label,
          direction: sc.direction || beforeScenario.direction,
          description: sc.description || beforeScenario.description,
          entryConditions: sc.entryConditions || beforeScenario.entryConditions,
          invalidationConditions: sc.invalidationConditions || beforeScenario.invalidationConditions,
          updatedAt: now,
        };
        nextDraft.scenarios![existingIdx] = updatedScenario;
        updatedScenarioPatches.push({
          id: beforeScenario.id,
          beforeScenario,
          afterScenario: deepClone(updatedScenario),
        });
        appliedFieldKeys.push(`scenarios.update.${beforeScenario.id}`);
        return;
      }
    }

    // Add new (strictly zero invented grade / outcome / trades)
    const newScenarioId = `scn_${now}_${Math.random().toString(36).substring(2, 7)}_${idx}`;
    const createdScenario: PlannedScenario = {
      id: newScenarioId,
      label: sc.label || `Scenario ${nextDraft.scenarios!.length + 1}`,
      direction: sc.direction,
      description: sc.description,
      entryConditions: sc.entryConditions,
      invalidationConditions: sc.invalidationConditions,
      strategy: '',
      createdAt: now,
      updatedAt: now,
    };
    nextDraft.scenarios!.push(createdScenario);
    addedScenarioIds.push(newScenarioId);
    appliedFieldKeys.push(`scenarios.add.${newScenarioId}`);
  });

  // 4. Retail Strategies
  if (selection.retailStrategyMode === 'skip') {
    if (proposal.retailStrategies.length > 0) skippedSections.push('retailStrategies');
  } else {
    const selectedSet = new Set(selection.selectedRetailTempIds);
    proposal.retailStrategies.forEach((rs, idx) => {
      if (!selectedSet.has(rs.tempId)) return;
      const newRsId = `rs_${now}_${Math.random().toString(36).substring(2, 7)}_${idx}`;
      const entry: RetailStrategyEntry = {
        id: newRsId,
        type: rs.type,
        timeframe: rs.timeframe || '4H',
        instrument: nextDraft.pair || 'XAUUSD',
        title: rs.title,
        presetKey: rs.presetKey,
        interpretation: rs.interpretation,
        configuration: rs.configuration,
        recordedValue: rs.recordedValue,
        signalOrCondition: rs.signalOrCondition,
        necklineOrTrigger: rs.necklineOrTrigger,
        keyZoneOrBoundary: rs.keyZoneOrBoundary,
        breakoutStatus: rs.breakoutStatus,
        notes: rs.notes,
        isSaved: true,
        createdAt: now,
        updatedAt: now,
      };
      nextDraft.retailStrategies!.push(entry);
      addedRetailStrategyIds.push(newRsId);
      appliedFieldKeys.push(`retailStrategies.${newRsId}`);
    });
    if (addedRetailStrategyIds.length > 0 && vis.otherSections?.retailStrategy === false) {
      hiddenAppliedCount++;
    }
  }

  const undoRecord: ImportUndoRecord = {
    id: `imp_undo_${now}_${Math.random().toString(36).substring(2, 7)}`,
    createdAt: now,
    fileName: proposal.fileName,
    appliedFieldKeys,
    metadataPatches,
    timeframePatches,
    addedScenarioIds,
    updatedScenarioPatches,
    addedRetailStrategyIds,
    hiddenAppliedCount,
  };

  return {
    nextDraft,
    undoRecord,
    appliedFieldKeys,
    skippedSections,
    hiddenAppliedCount,
  };
}

/**
 * Atomically reverses ONLY the imported field deltas while preserving any subsequent edits
 * the user made to unrelated fields, timeframes, scenarios, or retail strategy entries.
 */
export function undoLastImportFromDraft(
  latestDraft: AnalysisData,
  undoRecord: ImportUndoRecord
): AnalysisData {
  const reverted = deepClone(latestDraft);
  reverted.timeframes = { ...(reverted.timeframes || {}) };
  reverted.scenarios = [...(reverted.scenarios || [])];
  reverted.retailStrategies = [...(reverted.retailStrategies || [])];
  reverted.updatedAt = Date.now();

  const isSameJson = (a: unknown, b: unknown): boolean => {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return a === b;
    }
  };

  // 1. Revert metadata deltas (only if user has not manually overwritten them post-import)
  for (const mp of undoRecord.metadataPatches) {
    if (isSameJson((reverted as any)[mp.key], mp.afterValue)) {
      (reverted as any)[mp.key] = mp.beforeValue;
    }
  }

  // 2. Revert timeframe field deltas without clobbering unrelated or subsequent manual timeframe edits
  for (const tfPatch of undoRecord.timeframePatches) {
    const tf = tfPatch.timeframe;
    const currentTf = reverted.timeframes[tf];
    if (!currentTf) continue;

    const updatedTf = deepClone(currentTf);
    for (const fp of tfPatch.fieldPatches) {
      if (isSameJson((updatedTf as any)[fp.field], fp.afterValue)) {
        (updatedTf as any)[fp.field] = deepClone(fp.beforeValue);
      }
    }

    if (!tfPatch.existedBefore && !(TIMEFRAME_ORDER as TimeframeId[]).includes(tf)) {
      // Only remove non-core TF entry if no subsequent edits remain on other fields
      const hasOtherData = Boolean(
        updatedTf.overallBias ||
          updatedTf.biasSpecific ||
          updatedTf.note ||
          updatedTf.chartImageId ||
          updatedTf.swing?.direction ||
          updatedTf.internal?.direction ||
          updatedTf.fractal?.direction ||
          (updatedTf.fractal?.interpretation || '').trim() ||
          updatedTf.fractal?.swingRelation
      );
      if (!hasOtherData) {
        delete reverted.timeframes[tf];
        continue;
      }
    }
    reverted.timeframes[tf] = updatedTf;
  }

  // 3. Revert scenarios: remove imported additions, revert only imported scenario text deltas on updated scenarios
  //    so subsequent edits (e.g. grade, validity, executionStatus, strategy, manual refinements) stay intact.
  const addedSet = new Set(undoRecord.addedScenarioIds);
  reverted.scenarios = reverted.scenarios.filter((s) => !addedSet.has(s.id));

  const scenarioImportKeys: Array<
    'label' | 'direction' | 'description' | 'entryConditions' | 'invalidationConditions'
  > = ['label', 'direction', 'description', 'entryConditions', 'invalidationConditions'];

  for (const upd of undoRecord.updatedScenarioPatches) {
    const idx = reverted.scenarios.findIndex((s) => s.id === upd.id);
    if (idx < 0) continue;
    const currentScn = deepClone(reverted.scenarios[idx]);
    for (const key of scenarioImportKeys) {
      if (
        !isSameJson(upd.beforeScenario[key], upd.afterScenario[key]) &&
        isSameJson(currentScn[key], upd.afterScenario[key])
      ) {
        (currentScn as any)[key] = upd.beforeScenario[key];
      }
    }
    reverted.scenarios[idx] = currentScn;
  }

  // 4. Revert added retail strategy observations
  const addedRsSet = new Set(undoRecord.addedRetailStrategyIds);
  reverted.retailStrategies = reverted.retailStrategies.filter((r) => !addedRsSet.has(r.id));

  return reverted;
}

export function buildImportBatchProvenance(params: {
  ownerScope: string;
  targetReportId: string;
  proposal: DocumentImportProposal;
  appliedFieldKeys: string[];
  skippedSections: string[];
}): ImportBatchProvenance {
  const { ownerScope, targetReportId, proposal, appliedFieldKeys, skippedSections } = params;
  return {
    id: `imp_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
    ownerScope,
    targetReportId,
    fileName: proposal.fileName,
    fileType: proposal.fileType,
    fileSizeBytes: proposal.fileSizeBytes,
    fingerprintSha256: proposal.fingerprintSha256,
    profile: proposal.profile,
    extractionMethod: proposal.extractionMethod,
    pageCount: proposal.pageCount,
    appliedFieldKeys,
    skippedSections,
    unmappedNotesCount: proposal.unmappedNotes.length,
    importedAt: Date.now(),
  };
}

export function formatReadableTimeframeHint(tf: TimeframeId): string {
  return getTimeframeDisplayLabel(tf);
}
