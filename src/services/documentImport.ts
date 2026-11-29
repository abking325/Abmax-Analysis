import * as pdfjsLib from 'pdfjs-dist';
import {
  ALL_TIMEFRAME_ORDER,
  AnalysisData,
  CHART_PATTERN_PRESETS,
  DEFAULT_INSTRUMENTS_CONFIG,
  DeepLevelEntry,
  ImportBatchProvenance,
  ImportProfileType as ImportProfile,
  InstrumentsConfig,
  OverallBias,
  PlannedScenario,
  PriceLocation,
  RETAIL_INDICATOR_PRESETS,
  RetailStrategyEntry,
  ScenarioGrade,
  ImageAttachment,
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

if (typeof (Map.prototype as any).getOrInsertComputed !== 'function') {
  Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
    configurable: true,
    writable: true,
    value: function mapGetOrInsertComputed<K, V>(this: Map<K, V>, key: K, callbackFn: (key: K) => V): V {
      if (this.has(key)) return this.get(key) as V;
      const value = callbackFn(key);
      this.set(key, value);
      return value;
    },
  });
}

if (typeof (WeakMap.prototype as any).getOrInsertComputed !== 'function') {
  Object.defineProperty(WeakMap.prototype, 'getOrInsertComputed', {
    configurable: true,
    writable: true,
    value: function weakMapGetOrInsertComputed<K extends object, V>(
      this: WeakMap<K, V>,
      key: K,
      callbackFn: (key: K) => V
    ): V {
      if (this.has(key)) return this.get(key) as V;
      const value = callbackFn(key);
      this.set(key, value);
      return value;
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
  personalBiasNotes?: string;
  note?: string;
  priceLocation?: PriceLocation;
  priceLocationRange?: string;
  swingDirection?: 'Bullish' | 'Bearish' | 'Neutral';
  swingConfirmation?: 'Confirmed' | 'Waiting';
  swingHigh?: string;
  swingLow?: string;
  swingBosAt?: string;
  internalDirection?: 'Bullish' | 'Bearish' | 'Neutral';
  internalConfirmation?: 'Confirmed' | 'Waiting';
  internalHigh?: string;
  internalLow?: string;
  internalIbosAt?: string;
  fractalDirection?: 'Bullish' | 'Bearish' | 'Neutral';
  fractalConfirmation?: 'Confirmed' | 'Waiting';
  fractalBosAt?: string;
  fractalSwingRelation?: 'pullback' | 'main_trend';
  fractalInterpretation?: string;
  pmh?: string;
  pml?: string;
  pwh?: string;
  pwl?: string;
  pdh?: string;
  pdl?: string;
  supplyLevels?: string[];
  demandLevels?: string[];
  supportLevels?: string[];
  resistanceLevels?: string[];
  liquidityLevels?: string[];
  confidence: ImportConfidence;
  uncertaintyReason?: string;
  pageRef?: number;
}

export interface ProposedScenarioItem {
  tempId: string;
  label: string;
  direction: 'Buy' | 'Sell' | '';
  grade?: ScenarioGrade;
  strategy?: string;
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
  volumeOrConfirmation?: string;
  targetOrInvalidationNotes?: string;
  notes: string;
  confidence: ImportConfidence;
  uncertaintyReason?: string;
  pageRef?: number;
}

export interface ExtractedImportImage {
  tempId: string;
  dataUrl: string;
  pageRef: number;
  width: number;
  height: number;
  suggestedLabel?: string;
}

export type ImportImageTarget =
  | { kind: 'none' }
  | { kind: 'timeframe'; timeframe: TimeframeId }
  | { kind: 'scenario'; scenarioTempIdOrId: string }
  | { kind: 'retail'; retailTempId: string };

export interface OrderedExtractedLine {
  text: string;
  pageRef: number;
  zone: 'header' | 'col1' | 'col2' | 'col3' | 'full' | 'linear';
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
  extractedImages: ExtractedImportImage[];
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
  imageAssignments?: Record<string, ImportImageTarget>;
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

export interface PdfPositionedTextItem {
  str: string;
  x: number;
  y: number; // pdf.js bottom-up coordinate (0 = bottom)
  width?: number;
}

export interface ReconstructedPageLayout {
  pageRef: number;
  isThreeColumn: boolean;
  headerLines: OrderedExtractedLine[];
  colLines: [OrderedExtractedLine[], OrderedExtractedLine[], OrderedExtractedLine[]];
  fullWidthLines: OrderedExtractedLine[];
  linearLines: OrderedExtractedLine[];
}

function isPageFooterNoiseLine(text: string): boolean {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (!t) return true;
  if (/^Page\s+\d+\s+of\s+\d+$/i.test(t)) return true;
  if (/^ABMAX\s+ANALYSIS\s*[•·]/i.test(t)) return true;
  if (/^ABMAX\s+ANALYSIS\s*[•·].*Page\s+\d+\s+of\s+\d+$/i.test(t)) return true;
  return false;
}

function isHeaderBoxStripNoise(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return true;
  if (/^[SIF]:[BNAUW?].*/i.test(t) && /\b[SIF]:/i.test(t)) return true;
  return false;
}

function groupPositionedItemsIntoLines(
  items: Array<{ str: string; x: number; topY: number; width: number }>,
  rowTolerance: number
): Array<{ text: string; minX: number; maxX: number; topY: number }> {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.topY - b.topY) <= rowTolerance) return a.x - b.x;
    return a.topY - b.topY;
  });

  const rows: Array<{ topY: number; items: typeof items }> = [];
  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(item.topY - lastRow.topY) <= rowTolerance) {
      lastRow.items.push(item);
    } else {
      rows.push({ topY: item.topY, items: [item] });
    }
  }

  return rows
    .map((row) => {
      row.items.sort((a, b) => a.x - b.x);
      let line = '';
      let prevEnd = -1;
      for (const it of row.items) {
        const s = it.str;
        if (!s) continue;
        if (!line) {
          line = s;
        } else {
          const gap = prevEnd >= 0 ? it.x - prevEnd : 0;
          if (gap > 1.5 && !line.endsWith(' ') && !s.startsWith(' ')) {
            line += ' ' + s;
          } else {
            line += s;
          }
        }
        prevEnd = it.x + (it.width || s.length * 3.2);
      }
      const cleaned = line.replace(/\s+/g, ' ').trim();
      const minX = row.items[0]?.x ?? 0;
      const last = row.items[row.items.length - 1];
      const maxX = last ? last.x + (last.width || 0) : minX;
      return { text: cleaned, minX, maxX, topY: row.topY };
    })
    .filter((r) => Boolean(r.text));
}

function isColumnStartHeading(text: string): boolean {
  const t = (text || '').trim();
  if (/^(?:EXTERNAL LIQUIDITY|MAJOR LIQUIDITY WATCHLIST|OPENING CANDLE LEVELS|OVERALL NOTES)\b/i.test(t)) {
    return true;
  }
  if (/^RETAIL STRATEGY\b/i.test(t)) return true;
  if (/^(?:MONTHLY|WEEKLY|DAILY|4-HOUR|1-HOUR|15-MINUTE|5-MINUTE|1-MINUTE|1-YEAR|6-MONTH|3-MONTH|2-WEEK|3-DAY|12-HOUR|8-HOUR|6-HOUR|3-HOUR|2-HOUR|45-MIN|30-MIN|10-MIN|3-MIN|2-MIN)\s*\|/i.test(t)) {
    return true;
  }
  return false;
}

function isFullWidthSectionHeading(text: string): boolean {
  return /^(?:MATCHING VALUES|PLANNED SCENARIOS|TRADES TAKEN|ATTACHED CHARTS\s*(?:&|AND)?\s*SCREENSHOTS)\b/i.test(
    (text || '').trim()
  );
}

/**
 * Reconstructs geometric reading order on a PDF page, separating:
 * - Page 1 top header strip (above the 3 columns, discarding the 8 compact TF summary boxes)
 * - 3 columns (Col 1 -> Col 2 -> Col 3) so adjacent columns never bleed horizontally
 * - Full-width sections below columns (Matching Values, Planned Scenarios, Trades Taken, Attached Charts)
 * - Strips bottom "Page X of Y" and "ABMAX ANALYSIS • ..." footers.
 */
export function reconstructPageTextLayout(
  rawItems: PdfPositionedTextItem[],
  pageWidth: number,
  pageHeight: number,
  pageRef: number
): ReconstructedPageLayout {
  const safeW = pageWidth > 0 ? pageWidth : 595.28;
  const safeH = pageHeight > 0 ? pageHeight : 841.89;
  const rowTol = Math.max(2.5, safeH * 0.0045);
  const footerThresholdTopY = safeH * 0.945;

  const normalized = rawItems
    .filter((it) => typeof it.str === 'string' && it.str.trim().length > 0)
    .map((it) => ({
      str: it.str,
      x: Number(it.x) || 0,
      topY: safeH - (Number(it.y) || 0),
      width: Number(it.width) || 0,
    }))
    .filter((it) => !(it.topY >= footerThresholdTopY && isPageFooterNoiseLine(it.str)));

  const linearAll = groupPositionedItemsIntoLines(normalized, rowTol).filter(
    (row) => !isPageFooterNoiseLine(row.text)
  );

  // Column X thresholds matching A4 3-column ABMAX geometry (col1 ~5-34%, col2 ~35-65%, col3 ~66-95%)
  const c1End = safeW * 0.347;
  const c2End = safeW * 0.652;

  const colBandCounts = [0, 0, 0];
  for (const it of normalized) {
    if (it.topY >= footerThresholdTopY) continue;
    if (it.x < c1End) colBandCounts[0]++;
    else if (it.x < c2End) colBandCounts[1]++;
    else colBandCounts[2]++;
  }
  const activeColBands = colBandCounts.filter((c) => c >= 3).length;

  // Detect Page 1 header vs 3-column body boundary
  let bodyStartTopY = pageRef === 1 ? -1 : 0;
  if (pageRef === 1) {
    // Look for first column heading row (e.g. EXTERNAL LIQUIDITY, 4-HOUR |, 5-MINUTE |)
    for (const it of normalized) {
      if (isColumnStartHeading(it.str)) {
        if (bodyStartTopY < 0 || it.topY < bodyStartTopY) {
          bodyStartTopY = it.topY - 2;
        }
      }
    }
    // Also check grouped rows in case heading was split across items
    if (bodyStartTopY < 0) {
      for (const bandIdx of [0, 1, 2]) {
        const bandItems = normalized.filter((it) =>
          bandIdx === 0 ? it.x < c1End : bandIdx === 1 ? it.x < c2End && it.x >= c1End : it.x >= c2End
        );
        const bandRows = groupPositionedItemsIntoLines(bandItems, rowTol);
        for (const r of bandRows) {
          if (isColumnStartHeading(r.text)) {
            if (bodyStartTopY < 0 || r.topY < bodyStartTopY) {
              bodyStartTopY = r.topY - 2;
            }
          }
        }
      }
    }
  }

  // Detect full-width bottom sections (MATCHING VALUES / PLANNED SCENARIOS / TRADES TAKEN / ATTACHED CHARTS)
  let fullWidthStartTopY = safeH + 10;
  for (const r of linearAll) {
    if (r.topY >= Math.max(0, bodyStartTopY) && isFullWidthSectionHeading(r.text)) {
      fullWidthStartTopY = Math.min(fullWidthStartTopY, r.topY - 2);
      break;
    }
  }

  const hasAbmaxBodyMarkers = normalized.some((it) => isColumnStartHeading(it.str)) ||
    linearAll.some((r) => isFullWidthSectionHeading(r.text));
  const isThreeColumn =
    activeColBands >= 2 &&
    (hasAbmaxBodyMarkers ||
      (bodyStartTopY >= 0 &&
        normalized.some((it) => it.topY >= bodyStartTopY && it.topY < fullWidthStartTopY)));

  if (!isThreeColumn) {
    return {
      pageRef,
      isThreeColumn: false,
      headerLines: [],
      colLines: [[], [], []],
      fullWidthLines: [],
      linearLines: linearAll.map((r) => ({ text: r.text, pageRef, zone: 'linear' })),
    };
  }

  const effectiveBodyStart = bodyStartTopY >= 0 ? bodyStartTopY : 0;

  // 1. Header items on Page 1 (above bodyStartTopY)
  const headerItems = normalized.filter((it) => it.topY < effectiveBodyStart);
  const rawHeaderRows = groupPositionedItemsIntoLines(headerItems, rowTol);
  // Filter out the 8-box summary row on Page 1 header so summary box TF names/S:B chips don't bleed
  const summaryBoxStartIdx = rawHeaderRows.findIndex(
    (r) =>
      /^(?:1Y|6MO|3MO|Monthly|2W|Weekly|3D|Daily|12H|8H|6H|4H|3H|2H|1H|45MIN|30MIN|15M|10MIN|5M|3MIN|2MIN|1M)(?:\s+(?:1Y|6MO|3MO|Monthly|2W|Weekly|3D|Daily|12H|8H|6H|4H|3H|2H|1H|45MIN|30MIN|15M|10MIN|5M|3MIN|2MIN|1M)){2,}/i.test(
        r.text
      ) ||
      (/\bS:[BNAU?]/i.test(r.text) && /\bI:[BNAU?]/i.test(r.text))
  );
  const cleanHeaderRows = (
    summaryBoxStartIdx >= 0 ? rawHeaderRows.slice(0, summaryBoxStartIdx) : rawHeaderRows
  ).filter((r) => !isPageFooterNoiseLine(r.text) && !isHeaderBoxStripNoise(r.text));

  // 2. Column items (between effectiveBodyStart and fullWidthStartTopY)
  const colRaw = normalized.filter(
    (it) => it.topY >= effectiveBodyStart && it.topY < fullWidthStartTopY
  );
  const col1Raw = colRaw.filter((it) => it.x < c1End);
  const col2Raw = colRaw.filter((it) => it.x >= c1End && it.x < c2End);
  const col3Raw = colRaw.filter((it) => it.x >= c2End);

  const col1Rows = groupPositionedItemsIntoLines(col1Raw, rowTol)
    .filter((r) => !isPageFooterNoiseLine(r.text))
    .map((r): OrderedExtractedLine => ({ text: r.text, pageRef, zone: 'col1' }));
  const col2Rows = groupPositionedItemsIntoLines(col2Raw, rowTol)
    .filter((r) => !isPageFooterNoiseLine(r.text))
    .map((r): OrderedExtractedLine => ({ text: r.text, pageRef, zone: 'col2' }));
  const col3Rows = groupPositionedItemsIntoLines(col3Raw, rowTol)
    .filter((r) => !isPageFooterNoiseLine(r.text))
    .map((r): OrderedExtractedLine => ({ text: r.text, pageRef, zone: 'col3' }));

  // 3. Full-width items (>= fullWidthStartTopY)
  const fullRaw = normalized.filter((it) => it.topY >= fullWidthStartTopY);
  const fullRows = groupPositionedItemsIntoLines(fullRaw, rowTol)
    .filter((r) => !isPageFooterNoiseLine(r.text))
    .map((r): OrderedExtractedLine => ({ text: r.text, pageRef, zone: 'full' }));

  return {
    pageRef,
    isThreeColumn: true,
    headerLines: cleanHeaderRows.map((r) => ({ text: r.text, pageRef, zone: 'header' })),
    colLines: [col1Rows, col2Rows, col3Rows],
    fullWidthLines: fullRows,
    linearLines: linearAll.map((r) => ({ text: r.text, pageRef, zone: 'linear' })),
  };
}

/**
 * Merges reconstructed multi-page layouts in column-continuous order:
 * Header -> Col 1 (all pages) -> Col 2 (all pages) -> Col 3 (all pages) -> Full-width sections (all pages).
 * Prevents horizontal column bleed AND keeps cross-page timeframe continuations unbroken.
 */
export function mergeMulticolumnDocumentPages(layouts: ReconstructedPageLayout[]): {
  orderedLines: OrderedExtractedLine[];
  pageTexts: string[];
  combinedText: string;
} {
  const anyThreeCol = layouts.some((l) => l.isThreeColumn);
  if (!anyThreeCol) {
    const orderedLines = layouts.flatMap((l) => l.linearLines);
    const pageTexts = layouts.map((l) => l.linearLines.map((x) => x.text).join('\n').trim());
    return {
      orderedLines,
      pageTexts,
      combinedText: pageTexts.filter(Boolean).join('\n\n').trim(),
    };
  }

  const orderedLines: OrderedExtractedLine[] = [];
  for (const l of layouts) orderedLines.push(...l.headerLines);
  for (const l of layouts) orderedLines.push(...l.colLines[0]);
  for (const l of layouts) orderedLines.push(...l.colLines[1]);
  for (const l of layouts) orderedLines.push(...l.colLines[2]);
  for (const l of layouts) {
    if (l.isThreeColumn) {
      orderedLines.push(...l.fullWidthLines);
    } else {
      orderedLines.push(...l.linearLines);
    }
  }

  const pageTexts = layouts.map((l) => {
    if (!l.isThreeColumn) {
      return l.linearLines.map((x) => x.text).join('\n').trim();
    }
    return [
      ...l.headerLines,
      ...l.colLines[0],
      ...l.colLines[1],
      ...l.colLines[2],
      ...l.fullWidthLines,
    ]
      .map((x) => x.text)
      .join('\n')
      .trim();
  });

  return {
    orderedLines,
    pageTexts,
    combinedText: orderedLines.map((x) => x.text).join('\n').trim(),
  };
}

async function extractPdfPageRasterImages(
  pdfDoc: any,
  pageCount: number,
  signal?: AbortSignal
): Promise<ExtractedImportImage[]> {
  if (typeof document === 'undefined') return [];
  const extracted: ExtractedImportImage[] = [];
  const seenKeys = new Set<string>();

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    throwIfAborted(signal);
    try {
      const page = await pdfDoc.getPage(pageNum);
      const opList = await page.getOperatorList();
      const ops = (pdfjsLib as any).OPS || {};
      const imgObjIds: string[] = [];

      for (let i = 0; i < (opList.fnArray?.length || 0); i++) {
        const fn = opList.fnArray[i];
        if (fn === ops.paintImageXObject || fn === ops.paintImageXObjectRepeat) {
          const objId = opList.argsArray?.[i]?.[0];
          if (typeof objId === 'string' && !imgObjIds.includes(objId)) {
            imgObjIds.push(objId);
          }
        }
      }

      for (const objId of imgObjIds) {
        throwIfAborted(signal);
        const imgObj: any = await new Promise((resolve) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              resolve(null);
            }
          }, 250);
          try {
            const store = page.objs?.has?.(objId)
              ? page.objs
              : page.commonObjs?.has?.(objId)
              ? page.commonObjs
              : page.objs;
            if (!store || typeof store.get !== 'function') {
              clearTimeout(timer);
              resolve(null);
              return;
            }
            store.get(objId, (data: any) => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(data);
              }
            });
          } catch {
            clearTimeout(timer);
            resolve(null);
          }
        });

        if (!imgObj) continue;
        const w = Number(imgObj.width || imgObj.bitmap?.width || 0);
        const h = Number(imgObj.height || imgObj.bitmap?.height || 0);
        if (w < 40 || h < 40) continue; // Ignore decorative bars or tiny UI sprites

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        let drawn = false;
        if (imgObj.bitmap && typeof ImageBitmap !== 'undefined') {
          ctx.drawImage(imgObj.bitmap, 0, 0, w, h);
          drawn = true;
        } else if (imgObj.data && imgObj.data.length > 0) {
          const raw: Uint8ClampedArray | Uint8Array = imgObj.data;
          const imgData = ctx.createImageData(w, h);
          const pixels = w * h;
          if (raw.length === pixels * 4) {
            imgData.data.set(raw);
            ctx.putImageData(imgData, 0, 0);
            drawn = true;
          } else if (raw.length === pixels * 3) {
            for (let p = 0, s = 0; p < pixels * 4; p += 4, s += 3) {
              imgData.data[p] = raw[s];
              imgData.data[p + 1] = raw[s + 1];
              imgData.data[p + 2] = raw[s + 2];
              imgData.data[p + 3] = 255;
            }
            ctx.putImageData(imgData, 0, 0);
            drawn = true;
          } else if (raw.length === pixels) {
            for (let p = 0, s = 0; p < pixels * 4; p += 4, s += 1) {
              imgData.data[p] = raw[s];
              imgData.data[p + 1] = raw[s];
              imgData.data[p + 2] = raw[s];
              imgData.data[p + 3] = 255;
            }
            ctx.putImageData(imgData, 0, 0);
            drawn = true;
          }
        }

        if (!drawn) continue;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const dedupeKey = `${w}x${h}:${dataUrl.length}:${dataUrl.slice(0, 96)}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        extracted.push({
          tempId: `imp_img_${extracted.length + 1}`,
          dataUrl,
          pageRef: pageNum,
          width: w,
          height: h,
          suggestedLabel: `Page ${pageNum} Chart (${w}×${h})`,
        });
      }
    } catch {
      // Non-fatal image extraction failure
    }
  }

  return extracted;
}

function uint8ToDataUrl(uint8: Uint8Array, mimeType: string): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < uint8.length; i += chunkSize) {
    binary += String.fromCharCode(...uint8.subarray(i, i + chunkSize));
  }
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(uint8).toString('base64');
  return `data:${mimeType};base64,${b64}`;
}

export function parseAbmaxSchemaKeywords(rawKeywords: string | undefined | null): any | null {
  if (!rawKeywords || typeof rawKeywords !== 'string') return null;
  const idx = rawKeywords.indexOf('ABMAX_SCHEMA_V1:');
  if (idx === -1) return null;
  try {
    const encoded = rawKeywords.slice(idx + 'ABMAX_SCHEMA_V1:'.length).trim().split(/\s+/)[0];
    const parsed = JSON.parse(decodeURIComponent(encoded));
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 'ABMAX_SCHEMA_V1') {
      return null;
    }
    return parsed;
  } catch {
    return null;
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
  orderedLines?: OrderedExtractedLine[];
  extractedImages?: ExtractedImportImage[];
  embeddedSchema?: any;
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
    const lowerName = (file.name || '').toLowerCase();
    const mime =
      file.type ||
      (lowerName.endsWith('.png')
        ? 'image/png'
        : lowerName.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg');
    const uploadedImageList: ExtractedImportImage[] =
      uint8.length > 0 && uint8.length <= 4 * 1024 * 1024
        ? [
            {
              tempId: 'imp_img_1',
              dataUrl: uint8ToDataUrl(uint8, mime),
              pageRef: 1,
              width: 0,
              height: 0,
              suggestedLabel: file.name,
            },
          ]
        : [];

    if (options?.ocrOverrideFn) {
      const txt = (await options.ocrOverrideFn(1)).trim();
      if (!txt) throw new Error('No readable text detected in this image.');
      return {
        rawText: txt,
        pageTexts: [txt],
        extractedImages: uploadedImageList,
        pageCount: 1,
        extractionMethod: 'ocr_local',
        fingerprintSha256,
        warnings: ['Extracted via local OCR; inspect mapped values carefully before applying.'],
      };
    }
    const blob =
      file instanceof Blob ? file : new Blob([uint8], { type: mime });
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
      extractedImages: uploadedImageList,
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

  // Read optional sanitized ABMAX_SCHEMA_V1 round-trip payload from PDF metadata
  let embeddedSchema: any = null;
  try {
    const meta = await pdfDoc.getMetadata();
    const kw = meta?.info?.Keywords || meta?.metadata?.get?.('pdf:keywords') || '';
    embeddedSchema = parseAbmaxSchemaKeywords(kw);
  } catch {
    // Fallback cleanly to heuristic text extraction
  }

  const pageLayouts: ReconstructedPageLayout[] = [];
  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    throwIfAborted(signal);
    onProgress?.(
      15 + Math.round((pageNum / pageCount) * 45),
      `Extracting PDF text (page ${pageNum}/${pageCount})…`
    );
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const posItems: PdfPositionedTextItem[] = (textContent.items || [])
      .filter((item: any) => typeof item?.str === 'string' && item.str.trim().length > 0)
      .map((item: any) => ({
        str: item.str,
        x: Array.isArray(item.transform) ? Number(item.transform[4]) || 0 : 0,
        y: Array.isArray(item.transform) ? Number(item.transform[5]) || 0 : 0,
        width: Number(item.width) || 0,
      }));
    pageLayouts.push(reconstructPageTextLayout(posItems, viewport.width, viewport.height, pageNum));
  }

  onProgress?.(64, 'Inspecting embedded chart images…');
  const extractedImages = await extractPdfPageRasterImages(pdfDoc, pageCount, signal);

  const merged = mergeMulticolumnDocumentPages(pageLayouts);
  const meaningfulChars = merged.combinedText.replace(/\s+/g, '').length;

  // Threshold: if < 40 meaningful chars across whole PDF (and no valid embedded schema), fall back to local OCR
  if (meaningfulChars < 40 && !embeddedSchema) {
    const warnings: string[] = [
      'PDF contains little or no selectable text; falling back to local OCR across pages.',
    ];
    const ocrPages: string[] = [];
    let sharedWorkerBundle: { worker: any; cleanupAbort: () => void } | null = null;

    try {
      for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
        throwIfAborted(signal);
        onProgress?.(
          68 + Math.round((pageNum / pageCount) * 30),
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
      extractedImages,
      pageCount,
      extractionMethod: 'ocr_local',
      fingerprintSha256,
      warnings,
    };
  }

  await pdfDoc.destroy?.().catch(() => {});
  onProgress?.(100, 'PDF text extraction complete.');
  return {
    rawText: merged.combinedText,
    pageTexts: merged.pageTexts,
    orderedLines: merged.orderedLines,
    extractedImages,
    embeddedSchema,
    pageCount,
    extractionMethod: 'pdf_text',
    fingerprintSha256,
    warnings: [],
  };
}

/**
 * Strictly disambiguates all 23 TimeframeIds so '1M' (1 minute) never collides with Monthly ('Monthly' / '1MO')
 * or '3MO' vs '3MIN'. Handles spaces OR hyphens ('4-HOUR', '15-MINUTE', '1-MINUTE', '6-MONTH', '1-YEAR').
 */
export function detectTimeframeToken(text: string): {
  timeframe: TimeframeId;
  explicitMinOrMo: boolean;
} | null {
  const s = (text || '').trim();
  if (!s) return null;

  const patterns: Array<{ tf: TimeframeId; regex: RegExp; explicit: boolean }> = [
    // Monthly vs 1M first: check MO / Month / Monthly strictly
    { tf: '6MO', regex: /\b6[\s-]*(?:mo|mos|month|months)\b/i, explicit: true },
    { tf: '3MO', regex: /\b3[\s-]*(?:mo|mos|month|months)\b|\bquarterly\b/i, explicit: true },
    { tf: 'Monthly', regex: /\bmonthly\b|\b1[\s-]*(?:mo|month)\b|\bmn1?\b/i, explicit: true },
    { tf: '1Y', regex: /\b1[\s-]*(?:y|yr|year)\b|\byearly\b/i, explicit: true },
    { tf: '2W', regex: /\b2[\s-]*(?:w|wk|week|weeks)\b/i, explicit: true },
    { tf: 'Weekly', regex: /\bweekly\b|\b1[\s-]*(?:w|wk|week)\b|\bw1\b/i, explicit: true },
    { tf: '3D', regex: /\b3[\s-]*(?:d|day|days)\b/i, explicit: true },
    { tf: 'Daily', regex: /\bdaily\b|\b1[\s-]*(?:d|day)\b|\bd1\b/i, explicit: true },
    // Hours
    { tf: '12H', regex: /\b12[\s-]*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '8H', regex: /\b8[\s-]*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '6H', regex: /\b6[\s-]*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '4H', regex: /\b4[\s-]*(?:h|hr|hrs|hour|hours)\b|\bh4\b/i, explicit: true },
    { tf: '3H', regex: /\b3[\s-]*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '2H', regex: /\b2[\s-]*(?:h|hr|hrs|hour|hours)\b/i, explicit: true },
    { tf: '1H', regex: /\b1[\s-]*(?:h|hr|hrs|hour|hours)\b|\bh1\b/i, explicit: true },
    // Minutes (descending length / explicit)
    { tf: '45MIN', regex: /\b45[\s-]*(?:min|mins|minute|minutes|m)\b|\bm45\b/i, explicit: true },
    { tf: '30MIN', regex: /\b30[\s-]*(?:min|mins|minute|minutes|m)\b|\bm30\b/i, explicit: true },
    { tf: '15M', regex: /\b15[\s-]*(?:min|mins|minute|minutes|m)\b|\bm15\b/i, explicit: true },
    { tf: '10MIN', regex: /\b10[\s-]*(?:min|mins|minute|minutes|m)\b|\bm10\b/i, explicit: true },
    { tf: '5M', regex: /\b5[\s-]*(?:min|mins|minute|minutes|m)\b|\bm5\b/i, explicit: true },
    { tf: '3MIN', regex: /\b3[\s-]*(?:min|mins|minute|minutes|m(?!o))\b|\bm3\b/i, explicit: true },
    { tf: '2MIN', regex: /\b2[\s-]*(?:min|mins|minute|minutes|m)\b|\bm2\b/i, explicit: true },
    // Strict 1M: negative lookahead prevents matching '1MO' or '1month'
    { tf: '1M', regex: /\b1[\s-]*(?:min|mins|minute|minutes)\b|\b1m\b(?!o)|\bm1\b|\b1M\s*\(1\s*min\)/i, explicit: true },
  ];

  for (const p of patterns) {
    if (p.regex.test(s)) {
      return { timeframe: p.tf, explicitMinOrMo: p.explicit };
    }
  }
  return null;
}

function cleanDashEmpty(raw: string | undefined | null): string {
  const s = (raw || '').trim();
  if (
    !s ||
    /^[-–—]+$/.test(s) ||
    /^(?:n\/a|none|unset|not recorded|no detail recorded)$/i.test(s)
  ) {
    return '';
  }
  return s;
}

function parseBiasToken(text: string): OverallBias {
  if (/\b(?:bullish|long bias|uptrend|bull)\b/i.test(text)) return 'Bullish';
  if (/\b(?:bearish|short bias|downtrend|bear)\b/i.test(text)) return 'Bearish';
  if (/\b(?:neutral|ranging|sideways|consolidation)\b/i.test(text)) return 'Neutral';
  return '';
}

function parseStructureDirection(text: string): 'Bullish' | 'Bearish' | 'Neutral' | undefined {
  const b = parseBiasToken(text);
  if (b === 'Bullish' || b === 'Bearish' || b === 'Neutral') return b;
  return undefined;
}

function parseStructureConfirmation(text: string): 'Confirmed' | 'Waiting' | undefined {
  if (/\(\s*waiting\s*\)|\bwaiting\b/i.test(text)) return 'Waiting';
  if (/\(\s*confirmed\s*\)|\bconfirmed\b/i.test(text)) return 'Confirmed';
  return undefined;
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
  if (/\b(?:new\s*york|ny)\b/i.test(text)) return 'NY AM';
  return null;
}

function normalizeDateToken(raw: string): string | null {
  const iso = raw.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso) {
    const m = iso[2].padStart(2, '0');
    const d = iso[3].padStart(2, '0');
    return `${iso[1]}-${m}-${d}`;
  }
  const mdy = raw.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (mdy) {
    const m = mdy[1].padStart(2, '0');
    const d = mdy[2].padStart(2, '0');
    return `${mdy[3]}-${m}-${d}`;
  }
  return null;
}

function parseStructuredLevelsList(raw: string): string[] {
  const cleaned = cleanDashEmpty(raw);
  if (!cleaned) return [];
  return cleaned
    .split(/\s*,\s*/)
    .map((x) => cleanDashEmpty(x))
    .filter(Boolean);
}

function proposalFromEmbeddedSchema(params: {
  schema: any;
  rawText: string;
  pageCount: number;
  extractionMethod: 'pdf_text' | 'ocr_local' | 'external_multimodal';
  profile: ImportProfile;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  fingerprintSha256: string;
  extractedImages: ExtractedImportImage[];
  warnings: string[];
}): DocumentImportProposal {
  const {
    schema,
    rawText,
    pageCount,
    extractionMethod,
    profile,
    fileName,
    fileType,
    fileSizeBytes,
    fingerprintSha256,
    extractedImages,
    warnings,
  } = params;

  const metadata: ProposedMetadataFields = {};
  if (typeof schema.pair === 'string' && schema.pair.trim()) {
    metadata.pair = { value: schema.pair.trim() as TradingPair, confidence: 'high', rawMatch: schema.pair, pageRef: 1 };
  }
  if (typeof schema.date === 'string' && normalizeDateToken(schema.date)) {
    metadata.date = { value: normalizeDateToken(schema.date)!, confidence: 'high', rawMatch: schema.date, pageRef: 1 };
  }
  if (typeof schema.session === 'string') {
    const sTok = parseSessionToken(schema.session);
    if (sTok) {
      metadata.session = { value: sTok, confidence: 'high', rawMatch: schema.session, pageRef: 1 };
    }
  }
  if (typeof schema.title === 'string' && schema.title.trim()) {
    metadata.title = { value: schema.title.trim(), confidence: 'high', rawMatch: schema.title, pageRef: 1 };
  }
  if (typeof schema.overallNotes === 'string' && schema.overallNotes.trim()) {
    metadata.overallNotes = { value: schema.overallNotes.trim(), confidence: 'high', pageRef: 1 };
  }

  const timeframes: Partial<Record<TimeframeId, ProposedTimeframeUpdate>> = {};
  if (schema.timeframes && typeof schema.timeframes === 'object') {
    for (const tf of ALL_TIMEFRAME_ORDER) {
      const src = schema.timeframes[tf];
      if (!src || typeof src !== 'object') continue;
      const entry: ProposedTimeframeUpdate = {
        timeframe: tf,
        confidence: 'high',
        pageRef: 1,
      };
      if (src.overallBias) entry.overallBias = src.overallBias;
      if (src.biasSpecific) entry.biasSpecific = cleanDashEmpty(src.biasSpecific);
      if (src.personalBiasNotes) entry.personalBiasNotes = cleanDashEmpty(src.personalBiasNotes);
      if (src.note) entry.note = cleanDashEmpty(src.note);
      if (src.priceLocation?.location) entry.priceLocation = src.priceLocation.location;
      if (src.priceLocation?.levelRange) entry.priceLocationRange = cleanDashEmpty(src.priceLocation.levelRange);
      if (src.pmh) entry.pmh = cleanDashEmpty(src.pmh);
      if (src.pml) entry.pml = cleanDashEmpty(src.pml);
      if (src.pwh) entry.pwh = cleanDashEmpty(src.pwh);
      if (src.pwl) entry.pwl = cleanDashEmpty(src.pwl);
      if (src.pdh) entry.pdh = cleanDashEmpty(src.pdh);
      if (src.pdl) entry.pdl = cleanDashEmpty(src.pdl);
      if (src.swing) {
        if (src.swing.direction) entry.swingDirection = src.swing.direction;
        if (src.swing.confirmation) entry.swingConfirmation = src.swing.confirmation;
        if (src.swing.high) entry.swingHigh = cleanDashEmpty(src.swing.high);
        if (src.swing.low) entry.swingLow = cleanDashEmpty(src.swing.low);
        if (src.swing.bosAt) entry.swingBosAt = cleanDashEmpty(src.swing.bosAt);
      }
      if (src.internal) {
        if (src.internal.direction) entry.internalDirection = src.internal.direction;
        if (src.internal.confirmation) entry.internalConfirmation = src.internal.confirmation;
        if (src.internal.high) entry.internalHigh = cleanDashEmpty(src.internal.high);
        if (src.internal.low) entry.internalLow = cleanDashEmpty(src.internal.low);
        if (src.internal.ibosAt) entry.internalIbosAt = cleanDashEmpty(src.internal.ibosAt);
      }
      if (src.fractal) {
        if (src.fractal.direction) entry.fractalDirection = src.fractal.direction;
        if (src.fractal.confirmation) entry.fractalConfirmation = src.fractal.confirmation;
        if (src.fractal.fractalBosAt) entry.fractalBosAt = cleanDashEmpty(src.fractal.fractalBosAt);
        if (src.fractal.swingRelation) entry.fractalSwingRelation = src.fractal.swingRelation;
        if (src.fractal.interpretation) entry.fractalInterpretation = cleanDashEmpty(src.fractal.interpretation);
      }
      if (Array.isArray(src.supplyLevels)) entry.supplyLevels = src.supplyLevels.map((l: any) => l?.level || String(l)).filter(Boolean);
      if (Array.isArray(src.demandLevels)) entry.demandLevels = src.demandLevels.map((l: any) => l?.level || String(l)).filter(Boolean);
      if (Array.isArray(src.supportLevels)) entry.supportLevels = src.supportLevels.map((l: any) => l?.level || String(l)).filter(Boolean);
      if (Array.isArray(src.resistanceLevels)) entry.resistanceLevels = src.resistanceLevels.map((l: any) => l?.level || String(l)).filter(Boolean);
      if (Array.isArray(src.liquidityLevels)) entry.liquidityLevels = src.liquidityLevels.map((l: any) => l?.level || String(l)).filter(Boolean);
      timeframes[tf] = entry;
    }
  }

  const scenarios: ProposedScenarioItem[] = Array.isArray(schema.scenarios)
    ? schema.scenarios.map((sc: any, idx: number) => ({
        tempId: `imp_sc_${idx + 1}`,
        label: String(sc.label || `Scenario ${idx + 1}`),
        direction: sc.direction === 'Buy' || sc.direction === 'Sell' ? sc.direction : '',
        grade: typeof sc.grade === 'string' ? (sc.grade as ScenarioGrade) : undefined,
        strategy: typeof sc.strategy === 'string' ? sc.strategy : '',
        description: String(sc.description || ''),
        entryConditions: String(sc.entryConditions || ''),
        invalidationConditions: String(sc.invalidationConditions || ''),
        confidence: 'high' as ImportConfidence,
        pageRef: 1,
      }))
    : [];

  const retailStrategies: ProposedRetailStrategyItem[] = Array.isArray(schema.retailStrategies)
    ? schema.retailStrategies.map((rs: any, idx: number) => ({
        tempId: `imp_rs_${idx + 1}`,
        type: rs.type === 'indicator' ? 'indicator' : 'chart_pattern',
        presetKey: String(rs.presetKey || rs.title || 'Custom'),
        title: String(rs.title || rs.presetKey || 'Observation'),
        timeframe: (ALL_TIMEFRAME_ORDER.includes(rs.timeframe) ? rs.timeframe : '4H') as TimeframeId,
        interpretation:
          rs.interpretation === 'Bullish' || rs.interpretation === 'Bearish' || rs.interpretation === 'Neutral'
            ? rs.interpretation
            : '',
        configuration: cleanDashEmpty(rs.configuration) || undefined,
        recordedValue: cleanDashEmpty(rs.recordedValue) || undefined,
        signalOrCondition: cleanDashEmpty(rs.signalOrCondition) || undefined,
        necklineOrTrigger: cleanDashEmpty(rs.necklineOrTrigger) || undefined,
        keyZoneOrBoundary: cleanDashEmpty(rs.keyZoneOrBoundary) || undefined,
        breakoutStatus: cleanDashEmpty(rs.breakoutStatus) || undefined,
        notes: String(rs.notes || ''),
        confidence: 'high' as ImportConfidence,
        pageRef: 1,
      }))
    : [];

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
    extractedImages,
    unmappedNotes: [],
    warnings,
  };
}

export function parseExtractedTextToProposal(params: {
  rawText: string;
  pageTexts?: string[];
  orderedLines?: OrderedExtractedLine[];
  extractedImages?: ExtractedImportImage[];
  embeddedSchema?: any;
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
    orderedLines,
    extractedImages = [],
    embeddedSchema,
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

  const schemaFromText = embeddedSchema || parseAbmaxSchemaKeywords(rawText);
  if (schemaFromText) {
    return proposalFromEmbeddedSchema({
      schema: schemaFromText,
      rawText,
      pageCount,
      extractionMethod,
      profile,
      fileName,
      fileType,
      fileSizeBytes,
      fingerprintSha256,
      extractedImages,
      warnings,
    });
  }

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

  // Build unified line stream preserving page references
  const lineStream: OrderedExtractedLine[] =
    orderedLines && orderedLines.length > 0
      ? orderedLines
      : (pageTexts && pageTexts.length > 0 ? pageTexts : [rawText]).flatMap((pageContent, pIdx) => {
          const pageRef = pIdx + 1;
          return (pageContent || '')
            .split(/\r?\n/)
            .map((l) => l.replace(/\s+/g, ' ').trim())
            .filter((l) => Boolean(l) && !isPageFooterNoiseLine(l))
            .map((text): OrderedExtractedLine => ({ text, pageRef, zone: 'linear' }));
        });

  const metadata: ProposedMetadataFields = {};
  const timeframes: Partial<Record<TimeframeId, ProposedTimeframeUpdate>> = {};
  const scenarios: ProposedScenarioItem[] = [];
  const retailStrategies: ProposedRetailStrategyItem[] = [];
  const unmappedNotes: string[] = [];

  type SectionMode =
    | 'header'
    | 'liquidity'
    | 'watchlist'
    | 'timeframe'
    | 'opening_candles'
    | 'retail'
    | 'overall_notes'
    | 'matching_values'
    | 'scenarios'
    | 'trades'
    | 'charts';

  let section: SectionMode = 'header';
  let activeTf: TimeframeId | null = null;
  let activeTfSubField: 'note' | 'personal_bias' | 'fractal_note' | null = null;
  let activeScenarioIdx: number | null = null;
  let activeScenarioSubField: 'description' | 'entry' | 'invalidation' | null = null;
  let activeRetailIdx: number | null = null;
  const overallNotesLines: string[] = [];
  let prevHeaderCandidateLine: { text: string; pageRef: number } | null = null;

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

  for (let i = 0; i < lineStream.length; i++) {
    const { text: rawTextLine, pageRef, zone } = lineStream[i];
    const line = rawTextLine.replace(/\s+/g, ' ').trim();
    if (!line || isPageFooterNoiseLine(line)) continue;

    // 0. Check explicit section dividers first (always end any prior TF / Overall Notes / Scenario block)
    if (/^EXTERNAL LIQUIDITY\b/i.test(line)) {
      section = 'liquidity';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }
    if (/^MAJOR LIQUIDITY WATCHLIST\b/i.test(line)) {
      section = 'watchlist';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }
    if (/^OPENING CANDLE LEVELS\b/i.test(line)) {
      section = 'opening_candles';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }
    if (/^RETAIL STRATEGY(?:\s*\(\d+\))?$/i.test(line)) {
      section = 'retail';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }
    if (/^OVERALL\s*NOTES?\s*:?/i.test(line)) {
      section = 'overall_notes';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      const afterColon = cleanDashEmpty(line.replace(/^OVERALL\s*NOTES?\s*:?\s*/i, ''));
      if (afterColon) overallNotesLines.push(afterColon);
      continue;
    }
    if (/^MATCHING VALUES\b/i.test(line)) {
      section = 'matching_values';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }
    if (/^PLANNED SCENARIOS(?:\s*\(\d+\))?$/i.test(line)) {
      section = 'scenarios';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }
    if (/^TRADES TAKEN(?:\s*\(\d+\))?$/i.test(line)) {
      section = 'trades';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }
    if (/^ATTACHED CHARTS\s*(?:&|AND)?\s*SCREENSHOTS(?:\s*\(\d+\))?$/i.test(line)) {
      section = 'charts';
      activeTf = null;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;
      continue;
    }

    // 1. Metadata Header Recognition (works across single-line OR bullet-separated ABMAX PDF headers)
    const abmaxHeaderSub = line.match(/^ABMAX\s*\|\s*([A-Z0-9/_-]{3,16})\s+ANALYSIS\b/i);
    if (abmaxHeaderSub) {
      if (!metadata.pair) {
        metadata.pair = {
          value: abmaxHeaderSub[1].replace(/[^A-Z0-9]/gi, '').toUpperCase() as TradingPair,
          confidence: baseConfidence,
          rawMatch: line,
          pageRef,
        };
      }
      if (!metadata.title && prevHeaderCandidateLine) {
        metadata.title = {
          value: prevHeaderCandidateLine.text,
          confidence: baseConfidence,
          rawMatch: prevHeaderCandidateLine.text,
          pageRef: prevHeaderCandidateLine.pageRef,
        };
        prevHeaderCandidateLine = null;
      }
      continue;
    }

    const isProvenanceLine = /^(?:Status|Created|Updated|Export\s*Style)\s*:/i.test(line);
    if (isProvenanceLine) {
      // Ignore Created/Updated timestamps so they never overwrite Analysis Date or Title
      continue;
    }

    const titleMatch = line.match(/^(?:Report\s*)?Title\s*:\s*(.+)$/i);
    if (titleMatch && !metadata.title) {
      const cleanT = cleanDashEmpty(titleMatch[1]);
      if (cleanT) {
        metadata.title = {
          value: cleanT,
          confidence: baseConfidence,
          rawMatch: line,
          pageRef,
        };
      }
      continue;
    }

    // Inline multi-segment metadata line: "Date: 2026-11-27 • Session: NY AM • Timing: On time • Overall Alignment: ..."
    const hasInlineMetaMarkers =
      /\bDate\s*:/i.test(line) || /\bSession\s*:/i.test(line) || /\bPair\s*:/i.test(line);

    if (!metadata.pair) {
      const pairLabelMatch = line.match(/\b(?:Pair|Instrument|Symbol|Asset)\s*:\s*([A-Z0-9/_-]{3,16})/i);
      const upperLine = line.toUpperCase();
      const foundSymbol = pairLabelMatch
        ? pairLabelMatch[1].replace(/[^A-Z0-9]/g, '')
        : knownSymbols.find((sym) => new RegExp(`\\b${sym}\\b`, 'i').test(upperLine));
      if (foundSymbol) {
        metadata.pair = {
          value: foundSymbol as TradingPair,
          confidence: pairLabelMatch ? baseConfidence : 'medium',
          rawMatch: line,
          pageRef,
        };
      }
    }

    if (!metadata.date) {
      const explicitDateMatch = line.match(/\b(?:Analysis\s*)?Date\s*:\s*([^•|\n]+)/i);
      const dateSource = explicitDateMatch ? explicitDateMatch[1] : line;
      const dateVal = normalizeDateToken(dateSource);
      if (dateVal && (explicitDateMatch || section === 'header' || zone === 'header')) {
        metadata.date = {
          value: dateVal,
          confidence: explicitDateMatch ? baseConfidence : 'medium',
          rawMatch: line,
          pageRef,
        };
      }
    }

    if (!metadata.session) {
      const explicitSessMatch = line.match(/\b(?:Trading\s*)?Session\s*:\s*([^•|\n]+)/i);
      const sessToken = explicitSessMatch
        ? parseSessionToken(explicitSessMatch[1])
        : line.length < 48 && (section === 'header' || zone === 'header')
        ? parseSessionToken(line)
        : null;
      if (sessToken) {
        metadata.session = {
          value: sessToken,
          confidence: explicitSessMatch ? baseConfidence : 'medium',
          rawMatch: line,
          pageRef,
        };
      }
    }

    if (hasInlineMetaMarkers && (section === 'header' || zone === 'header')) {
      continue;
    }

    // Track plain title line above "ABMAX | <PAIR> ANALYSIS" in Page 1 header without swallowing content lines
    const looksLikeStructuredLine =
      /:|\|/.test(line) ||
      /^(?:Scenario|Plan|Setup|Chart\s*Pattern|Pattern|Indicator|1Y|6MO|3MO|Monthly|2W|Weekly|3D|Daily|12H|8H|6H|4H|3H|2H|1H|45MIN|30MIN|15M|10MIN|5M|3MIN|2MIN|1M)\b/i.test(
        line
      );
    if (
      (section === 'header' || zone === 'header') &&
      pageRef === 1 &&
      !metadata.title &&
      !abmaxHeaderSub &&
      !isHeaderBoxStripNoise(line) &&
      !looksLikeStructuredLine &&
      line.length >= 2 &&
      line.length <= 140 &&
      !/^(?:Time|Timing|Overall\s*Alignment)\s*:/i.test(line)
    ) {
      prevHeaderCandidateLine = { text: line, pageRef };
      if (zone === 'header') {
        continue;
      }
    }

    // 2. Ignore full-width read-only summary/trade/chart sections safely
    if (section === 'matching_values') {
      // Deduplicated repeated values already belong to their respective timeframes; never re-trigger TF parsing
      continue;
    }
    if (section === 'trades') {
      // "No trades recorded." or recorded trade summary lines never fabricate scenarios/trades
      continue;
    }
    if (section === 'charts') {
      continue;
    }

    // 3. Inside OVERALL NOTES block
    if (section === 'overall_notes') {
      const cleanedNote = cleanDashEmpty(line);
      if (cleanedNote && !isPageFooterNoiseLine(cleanedNote)) {
        overallNotesLines.push(cleanedNote);
      }
      continue;
    }

    // 4. Inside RETAIL STRATEGY block
    if (section === 'retail') {
      const rsHeaderMatch = line.match(
        /^[•*-]?\s*\[(Pattern|Indicator)\s*\|\s*([^\]]+)\]\s*(.+)$/i
      );
      if (rsHeaderMatch) {
        const isPat = rsHeaderMatch[1].toLowerCase() === 'pattern';
        const tfTok = detectTimeframeToken(rsHeaderMatch[2]);
        const tf: TimeframeId = tfTok?.timeframe || '4H';
        let rawTitleAndInterp = rsHeaderMatch[3].trim();
        let interp: 'Bullish' | 'Bearish' | 'Neutral' | '' = '';
        const parenInterp = rawTitleAndInterp.match(/\((Bullish|Bearish|Neutral)\)\s*$/i);
        if (parenInterp) {
          interp = (parenInterp[1][0].toUpperCase() + parenInterp[1].slice(1).toLowerCase()) as
            | 'Bullish'
            | 'Bearish'
            | 'Neutral';
          rawTitleAndInterp = rawTitleAndInterp.slice(0, parenInterp.index).trim();
        }
        const matchedPat = CHART_PATTERN_PRESETS.find(
          (p) => p !== 'Custom' && p.toLowerCase() === rawTitleAndInterp.toLowerCase()
        );
        const matchedInd = RETAIL_INDICATOR_PRESETS.find(
          (p) => p !== 'Custom' && p.toLowerCase() === rawTitleAndInterp.toLowerCase()
        );
        const presetKey = isPat
          ? matchedPat || 'Custom'
          : matchedInd || 'Custom';

        retailStrategies.push({
          tempId: `imp_rs_${retailStrategies.length + 1}`,
          type: isPat ? 'chart_pattern' : 'indicator',
          presetKey,
          title: rawTitleAndInterp || presetKey,
          timeframe: tf,
          interpretation: interp,
          notes: '',
          confidence: extractionMethod === 'pdf_text' ? 'high' : 'medium',
          uncertaintyReason:
            profile === 'market_structure' && !isPat
              ? 'Indicator observation detected under Market Structure profile — confirm before applying.'
              : undefined,
          pageRef,
        });
        activeRetailIdx = retailStrategies.length - 1;
        continue;
      }

      if (activeRetailIdx !== null) {
        const rs = retailStrategies[activeRetailIdx];
        if (/^Notes\s*:\s*/i.test(line)) {
          const n = cleanDashEmpty(line.replace(/^Notes\s*:\s*/i, ''));
          if (n) rs.notes = rs.notes ? `${rs.notes}\n${n}` : n;
          continue;
        }
        // Structured pipe-separated fields: Config: 14 | Value: 72 | Signal: Overbought
        const segments = line.split(/\s*\|\s*/);
        let matchedSegment = false;
        for (const seg of segments) {
          const kv = seg.match(/^([A-Za-z/ ]+?)\s*:\s*(.+)$/);
          if (!kv) continue;
          const k = kv[1].trim().toLowerCase();
          const v = cleanDashEmpty(kv[2]);
          if (!v) continue;
          matchedSegment = true;
          if (k === 'trigger') rs.necklineOrTrigger = v;
          else if (k === 'zone') rs.keyZoneOrBoundary = v;
          else if (k === 'status') rs.breakoutStatus = v;
          else if (k === 'confirmation') rs.volumeOrConfirmation = v;
          else if (k === 'target/inv') rs.targetOrInvalidationNotes = v;
          else if (k === 'config') rs.configuration = v;
          else if (k === 'value') rs.recordedValue = v;
          else if (k === 'signal') rs.signalOrCondition = v;
        }
        if (rs.type === 'indicator' && !rs.recordedValue && !rs.uncertaintyReason) {
          rs.uncertaintyReason = 'Indicator reading not present in source; Recorded Value will remain blank.';
        }
        if (matchedSegment) continue;
        if (cleanDashEmpty(line)) {
          rs.notes = rs.notes ? `${rs.notes}\n${line}` : line;
        }
        continue;
      }
    }

    // 5. Planned Scenario block start (inside PLANNED SCENARIOS or anywhere with explicit Scenario heading)
    const exportedScenarioMatch = line.match(
      /^[•*-]?\s*(?:Planned\s*)?(?:Scenario|Plan|Setup)\s*([A-Z0-9]+)?\s*(?:\[(Buy|Sell)\]|\((Buy|Sell)\))?\s*(?:[:—–-]\s*(.+?))?(?:\s*\[\d+\s*chart\(s\)\])?$/i
    );
    const hasExplicitScenarioPrefix =
      /^[•*-]?\s*(?:Planned\s*)?(?:Scenario|Plan|Setup)\b/i.test(line) &&
      !/^Scenarios?\s*\(\d+\)/i.test(line) &&
      !/^Planned\s*Scenarios?/i.test(line) &&
      !/^No scenarios recorded/i.test(line);

    if (
      hasExplicitScenarioPrefix &&
      exportedScenarioMatch &&
      (section === 'scenarios' || /\[(?:Buy|Sell)\]|\((?:Buy|Sell)\)|:|—/i.test(line))
    ) {
      const wasInScenariosSection = section === 'scenarios';
      section = 'scenarios';
      activeTf = null;
      activeTfSubField = null;
      activeRetailIdx = null;
      activeScenarioSubField = null;

      const numOrCode = exportedScenarioMatch[1] || String(scenarios.length + 1);
      const dirRaw = exportedScenarioMatch[2] || exportedScenarioMatch[3] || '';
      let tail = (exportedScenarioMatch[4] || '').replace(/\[\d+\s*chart\(s\)\]/gi, '').trim();

      let parsedStrategy = '';
      let parsedDesc = '';
      if (wasInScenariosSection && (dirRaw || /—/.test(line))) {
        // Exported ABMAX format puts Strategy name after "—"
        if (tail && !/^No strategy/i.test(tail)) {
          parsedStrategy = tail;
        }
      } else {
        parsedDesc = tail;
      }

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
        strategy: parsedStrategy,
        description: parsedDesc,
        entryConditions: '',
        invalidationConditions: '',
        confidence: baseConfidence,
        pageRef,
      });
      activeScenarioIdx = scenarios.length - 1;
      continue;
    }

    if (section === 'scenarios' && /^No scenarios recorded\.?$/i.test(line)) {
      continue;
    }

    // 6. Scenario detail lines inside active Scenario block
    if (activeScenarioIdx !== null && section === 'scenarios') {
      const sc = scenarios[activeScenarioIdx];
      const entryMatch = line.match(/^(?:Entry(?:\s*Rules|\s*Conditions|\s*Trigger)?|Trigger)\s*:\s*(.+)$/i);
      const invMatch = line.match(/^(?:Invalidation(?:\s*Conditions|\s*Rules)?|Stop\s*Thesis)\s*:\s*(.+)$/i);
      const descMatch = line.match(/^(?:Description|Thesis|Summary)\s*:\s*(.+)$/i);
      if (entryMatch) {
        activeScenarioSubField = 'entry';
        const v = cleanDashEmpty(entryMatch[1]);
        if (v) sc.entryConditions = sc.entryConditions ? `${sc.entryConditions}\n${v}` : v;
        continue;
      }
      if (invMatch) {
        activeScenarioSubField = 'invalidation';
        const v = cleanDashEmpty(invMatch[1]);
        if (v) {
          sc.invalidationConditions = sc.invalidationConditions
            ? `${sc.invalidationConditions}\n${v}`
            : v;
        }
        continue;
      }
      if (descMatch) {
        activeScenarioSubField = 'description';
        const v = cleanDashEmpty(descMatch[1]);
        if (v) sc.description = sc.description ? `${sc.description}\n${v}` : v;
        continue;
      }
      if (activeScenarioSubField && cleanDashEmpty(line)) {
        if (activeScenarioSubField === 'entry') {
          sc.entryConditions = sc.entryConditions ? `${sc.entryConditions} ${line}` : line;
        } else if (activeScenarioSubField === 'invalidation') {
          sc.invalidationConditions = sc.invalidationConditions ? `${sc.invalidationConditions} ${line}` : line;
        } else {
          sc.description = sc.description ? `${sc.description} ${line}` : line;
        }
        continue;
      }
    }

    // 7. Timeframe Heading Detection (strict: heading prefix only, never inside notes/subfields)
    const pipeOrColonHead = (line.split(/[:|–—]/)[0] || '').replace(/\s+(?:overall\s*)?bias\s*$/i, '').trim();
    const isExplicitTfHeading =
      /^[^:|\-–—]{1,22}\s*\|/.test(line) ||
      /^(?:1Y|6MO|3MO|Monthly|2W|Weekly|3D|Daily|12H|8H|6H|4H|3H|2H|1H|45MIN|30MIN|15M|10MIN|5M|3MIN|2MIN|1M|1-YEAR|6-MONTH|3-MONTH|2-WEEK|3-DAY|12-HOUR|8-HOUR|6-HOUR|3-HOUR|2-HOUR|4-HOUR|1-HOUR|45-MIN|30-MIN|15-MINUTE|10-MIN|5-MINUTE|3-MIN|2-MIN|1-MINUTE)\b(?:\s*\(1\s*min\))?(?:\s+(?:overall\s*)?bias)?(?:\s*[:|\-–—]|$)/i.test(
        line
      );

    const headTfToken = isExplicitTfHeading ? detectTimeframeToken(pipeOrColonHead) : null;
    if (headTfToken) {
      section = 'timeframe';
      activeTf = headTfToken.timeframe;
      activeTfSubField = null;
      activeScenarioIdx = null;
      activeScenarioSubField = null;
      activeRetailIdx = null;

      const entry = ensureTfEntry(headTfToken.timeframe, pageRef);
      const afterSep = line.includes('|')
        ? line.slice(line.indexOf('|') + 1).trim()
        : line.replace(/^[^:|\-–—]{1,32}[:|\-–—]\s*/i, '').trim();

      const bias = parseBiasToken(afterSep || line);
      if (bias && !entry.overallBias) {
        entry.overallBias = bias;
      }
      const loc = parsePriceLocationToken(afterSep);
      if (loc && !entry.priceLocation) {
        entry.priceLocation = loc;
      }
      if (headTfToken.timeframe === '1M' && /\bmonthly\b/i.test(line)) {
        entry.uncertaintyReason =
          'Line mentioned both 1M and Monthly wording; verify minute vs monthly timeframe mapping.';
        entry.confidence = 'low';
      }
      continue;
    }

    // 8. Detail lines within an active Timeframe section (NEVER hijack activeTf from inner text!)
    if (section === 'timeframe' && activeTf) {
      const entry = ensureTfEntry(activeTf, pageRef);

      if (/^No detail recorded\.?$/i.test(line) || /^Deep alignment\s*:/i.test(line) || /^Chart Screenshot\s*:/i.test(line)) {
        activeTfSubField = null;
        continue;
      }

      // Join narrow-column wrapped continuation lines for structured pipe/level fields
      const isWrappableStructuredLine =
        /^(?:Previous\s+(?:Month|Week|Day)|Swing(?:\s*Structure)?|Internal(?:\s*Structure)?|Fractal(?:\s*\(CHoCH\))?|Supply\s*Levels?|Demand\s*Levels?|Support\s*Levels?|Resistance\s*Levels?|Liquidity\s*Levels?)\s*:/i.test(
          line
        );
      let effectiveLine = line;
      if (isWrappableStructuredLine) {
        const isFieldOrHeaderBoundary = (cand: string): boolean =>
          !cand ||
          isPageFooterNoiseLine(cand) ||
          /^(?:EXTERNAL LIQUIDITY|MAJOR LIQUIDITY WATCHLIST|OPENING CANDLE LEVELS|RETAIL STRATEGY|OVERALL\s*NOTES?|MATCHING VALUES|PLANNED SCENARIOS|TRADES TAKEN|ATTACHED CHARTS)\b/i.test(
            cand
          ) ||
          /^(?:(?:Overall\s*)?Bias|My\s+(?:Monthly|Weekly|Daily)\s+Bias|Price\s*Location|Previous\s+(?:Month|Week|Day)|Swing(?:\s*Structure)?|Internal(?:\s*Structure)?|Fractal(?:\s*\(CHoCH\))?|Fractal\s*Note|Supply\s*Levels?|Demand\s*Levels?|Support\s*Levels?|Resistance\s*Levels?|Liquidity\s*Levels?|Deep\s*alignment|Chart\s*Screenshot|Notes?|Summary|Commentary)\s*:/i.test(
            cand
          ) ||
          /^No detail recorded\.?$/i.test(cand) ||
          /^(?:1Y|6MO|3MO|Monthly|2W|Weekly|3D|Daily|12H|8H|6H|4H|3H|2H|1H|45MIN|30MIN|15M|10MIN|5M|3MIN|2MIN|1M|1-YEAR|6-MONTH|3-MONTH|2-WEEK|3-DAY|12-HOUR|8-HOUR|6-HOUR|3-HOUR|2-HOUR|4-HOUR|1-HOUR|45-MIN|30-MIN|15-MINUTE|10-MIN|5-MINUTE|3-MIN|2-MIN|1-MINUTE)\b(?:\s*\(1\s*min\))?(?:\s+(?:overall\s*)?bias)?(?:\s*[:|\-–—]|$)/i.test(
            cand
          );

        while (i + 1 < lineStream.length) {
          const nextItem = lineStream[i + 1];
          const nextClean = nextItem.text.replace(/\s+/g, ' ').trim();
          if (
            nextItem.pageRef !== pageRef ||
            nextItem.zone !== zone ||
            isFieldOrHeaderBoundary(nextClean)
          ) {
            break;
          }
          effectiveLine = `${effectiveLine} ${nextClean}`.replace(/\s+/g, ' ').trim();
          i++;
        }
      }

      // Bias line
      const biasExplicit = effectiveLine.match(/^(?:Overall\s*)?Bias\s*:\s*(.+)$/i);
      if (biasExplicit) {
        activeTfSubField = null;
        const val = cleanDashEmpty(biasExplicit[1]);
        if (val) {
          const parsedB = parseBiasToken(val);
          if (parsedB && val.toLowerCase() === parsedB.toLowerCase()) {
            entry.overallBias = parsedB;
          } else {
            if (parsedB && !entry.overallBias) entry.overallBias = parsedB;
            entry.biasSpecific = val;
          }
        }
        continue;
      }

      // Personal HTF Bias ("My Monthly Bias:", "My Weekly Bias:", "My Daily Bias:")
      const personalBiasMatch = effectiveLine.match(/^My\s+(Monthly|Weekly|Daily)\s+Bias\s*:\s*(.*)$/i);
      if (personalBiasMatch) {
        activeTfSubField = 'personal_bias';
        const val = cleanDashEmpty(personalBiasMatch[2]);
        if (val) {
          entry.personalBiasNotes = entry.personalBiasNotes
            ? `${entry.personalBiasNotes}\n${val}`
            : val;
        }
        continue;
      }

      // Price Location: Discount (93800 - 94200)
      const locExplicit = effectiveLine.match(/^Price\s*Location\s*:\s*(.+)$/i);
      if (locExplicit) {
        activeTfSubField = null;
        const rawLoc = locExplicit[1].trim();
        const parsedLoc = parsePriceLocationToken(rawLoc);
        if (parsedLoc) entry.priceLocation = parsedLoc;
        const parenRange = rawLoc.match(/\(([^)]+)\)/);
        if (parenRange) {
          const rangeVal = cleanDashEmpty(parenRange[1]);
          if (rangeVal) entry.priceLocationRange = rangeVal;
        }
        continue;
      }

      // Previous Month / Week / Day levels (preserving slash/range and turning — into '')
      const prevLevelMatch = effectiveLine.match(/^Previous\s+(Month|Week|Day)\s*:\s*(.+)$/i);
      if (prevLevelMatch) {
        activeTfSubField = null;
        const segs = prevLevelMatch[2].split(/\s*\|\s*/);
        for (const seg of segs) {
          const pmhM = seg.match(/^PMH\s+(.+)$/i);
          const pmlM = seg.match(/^PML\s+(.+)$/i);
          const pwhM = seg.match(/^PWH\s+(.+)$/i);
          const pwlM = seg.match(/^PWL\s+(.+)$/i);
          const pdhM = seg.match(/^PDH\s+(.+)$/i);
          const pdlM = seg.match(/^PDL\s+(.+)$/i);
          if (pmhM) {
            const v = cleanDashEmpty(pmhM[1]);
            if (v) ensureTfEntry('Monthly', pageRef).pmh = v;
          } else if (pmlM) {
            const v = cleanDashEmpty(pmlM[1]);
            if (v) ensureTfEntry('Monthly', pageRef).pml = v;
          } else if (pwhM) {
            const v = cleanDashEmpty(pwhM[1]);
            if (v) ensureTfEntry('Weekly', pageRef).pwh = v;
          } else if (pwlM) {
            const v = cleanDashEmpty(pwlM[1]);
            if (v) ensureTfEntry('Weekly', pageRef).pwl = v;
          } else if (pdhM) {
            const v = cleanDashEmpty(pdhM[1]);
            if (v) ensureTfEntry('Daily', pageRef).pdh = v;
          } else if (pdlM) {
            const v = cleanDashEmpty(pdlM[1]);
            if (v) ensureTfEntry('Daily', pageRef).pdl = v;
          }
        }
        continue;
      }

      // Inline PMH:/PML:/PWH:/PWL:/PDH:/PDL: (OCR / plain-text format, ignoring "Taken" near PDH/PWL)
      if (/\b(?:PMH|PML|PWH|PWL|PDH|PDL)\s*[:=]/i.test(effectiveLine)) {
        const pmhM = effectiveLine.match(/\bPMH\s*[:=]\s*([^\s|,]+(?:\s*[-/]\s*[^\s|,]+)?)/i);
        const pmlM = effectiveLine.match(/\bPML\s*[:=]\s*([^\s|,]+(?:\s*[-/]\s*[^\s|,]+)?)/i);
        const pwhM = effectiveLine.match(/\bPWH\s*[:=]\s*([^\s|,]+(?:\s*[-/]\s*[^\s|,]+)?)/i);
        const pwlM = effectiveLine.match(/\bPWL\s*[:=]\s*([^\s|,]+(?:\s*[-/]\s*[^\s|,]+)?)/i);
        const pdhM = effectiveLine.match(/\bPDH\s*[:=]\s*([^\s|,]+(?:\s*[-/]\s*[^\s|,]+)?)/i);
        const pdlM = effectiveLine.match(/\bPDL\s*[:=]\s*([^\s|,]+(?:\s*[-/]\s*[^\s|,]+)?)/i);
        if (pmhM && cleanDashEmpty(pmhM[1])) ensureTfEntry('Monthly', pageRef).pmh = cleanDashEmpty(pmhM[1]);
        if (pmlM && cleanDashEmpty(pmlM[1])) ensureTfEntry('Monthly', pageRef).pml = cleanDashEmpty(pmlM[1]);
        if (pwhM && cleanDashEmpty(pwhM[1])) ensureTfEntry('Weekly', pageRef).pwh = cleanDashEmpty(pwhM[1]);
        if (pwlM && cleanDashEmpty(pwlM[1])) ensureTfEntry('Weekly', pageRef).pwl = cleanDashEmpty(pwlM[1]);
        if (pdhM && cleanDashEmpty(pdhM[1])) ensureTfEntry('Daily', pageRef).pdh = cleanDashEmpty(pdhM[1]);
        if (pdlM && cleanDashEmpty(pdlM[1])) ensureTfEntry('Daily', pageRef).pdl = cleanDashEmpty(pdlM[1]);
        continue;
      }

      // Swing: Bullish (Confirmed) | High 96000 | Low 93500 | BOS 95800
      const swingMatch = effectiveLine.match(/^Swing(?:\s*Structure)?\s*:\s*(.+)$/i);
      if (swingMatch) {
        activeTfSubField = null;
        const segs = swingMatch[1].split(/\s*\|\s*/);
        const dirSeg = segs[0] || '';
        const dir = parseStructureDirection(dirSeg);
        const conf = parseStructureConfirmation(dirSeg);
        if (dir) entry.swingDirection = dir;
        if (conf) entry.swingConfirmation = conf;
        for (const seg of segs.slice(1)) {
          const hM = seg.match(/^High\s+(.+)$/i);
          const lM = seg.match(/^Low\s+(.+)$/i);
          const bM = seg.match(/^BOS\s+(.+)$/i);
          if (hM && cleanDashEmpty(hM[1])) entry.swingHigh = cleanDashEmpty(hM[1]);
          if (lM && cleanDashEmpty(lM[1])) entry.swingLow = cleanDashEmpty(lM[1]);
          if (bM && cleanDashEmpty(bM[1])) entry.swingBosAt = cleanDashEmpty(bM[1]);
        }
        continue;
      }

      // Internal: Bearish (Waiting) | High — | Low — | iBOS —
      const internalMatch = effectiveLine.match(/^Internal(?:\s*Structure)?\s*:\s*(.+)$/i);
      if (internalMatch) {
        activeTfSubField = null;
        const segs = internalMatch[1].split(/\s*\|\s*/);
        const dirSeg = segs[0] || '';
        const dir = parseStructureDirection(dirSeg);
        const conf = parseStructureConfirmation(dirSeg);
        if (dir) entry.internalDirection = dir;
        if (conf) entry.internalConfirmation = conf;
        for (const seg of segs.slice(1)) {
          const hM = seg.match(/^High\s+(.+)$/i);
          const lM = seg.match(/^Low\s+(.+)$/i);
          const bM = seg.match(/^iBOS\s+(.+)$/i);
          if (hM && cleanDashEmpty(hM[1])) entry.internalHigh = cleanDashEmpty(hM[1]);
          if (lM && cleanDashEmpty(lM[1])) entry.internalLow = cleanDashEmpty(lM[1]);
          if (bM && cleanDashEmpty(bM[1])) entry.internalIbosAt = cleanDashEmpty(bM[1]);
        }
        continue;
      }

      // Fractal (CHoCH): Bullish (Confirmed) | BOS 94850 | Role: Pullback vs Swing
      const fractalMatch = effectiveLine.match(/^Fractal(?:\s*\(CHoCH\))?\s*:\s*(.+)$/i);
      if (fractalMatch) {
        activeTfSubField = null;
        const segs = fractalMatch[1].split(/\s*\|\s*/);
        const dirSeg = segs[0] || '';
        const dir = parseStructureDirection(dirSeg);
        const conf = parseStructureConfirmation(dirSeg);
        if (dir) entry.fractalDirection = dir;
        if (conf) entry.fractalConfirmation = conf;
        for (const seg of segs.slice(1)) {
          const bosM = seg.match(/^BOS\s+(.+)$/i);
          const roleM = seg.match(/^Role\s*:\s*(.+)$/i);
          if (bosM && cleanDashEmpty(bosM[1])) entry.fractalBosAt = cleanDashEmpty(bosM[1]);
          if (roleM) {
            if (/pullback/i.test(roleM[1])) entry.fractalSwingRelation = 'pullback';
            else if (/main\s*trend/i.test(roleM[1])) entry.fractalSwingRelation = 'main_trend';
          }
        }
        continue;
      }

      const fractalNoteMatch = effectiveLine.match(/^Fractal\s*Note\s*:\s*(.+)$/i);
      if (fractalNoteMatch) {
        activeTfSubField = 'fractal_note';
        const v = cleanDashEmpty(fractalNoteMatch[1]);
        if (v) entry.fractalInterpretation = v;
        continue;
      }

      // Structured Deep Levels
      const supM = effectiveLine.match(/^Supply\s*Levels?\s*:\s*(.+)$/i);
      if (supM) {
        activeTfSubField = null;
        const list = parseStructuredLevelsList(supM[1]);
        if (list.length > 0) entry.supplyLevels = [...(entry.supplyLevels || []), ...list];
        continue;
      }
      const demM = effectiveLine.match(/^Demand\s*Levels?\s*:\s*(.+)$/i);
      if (demM) {
        activeTfSubField = null;
        const list = parseStructuredLevelsList(demM[1]);
        if (list.length > 0) entry.demandLevels = [...(entry.demandLevels || []), ...list];
        continue;
      }
      const suppM = effectiveLine.match(/^Support\s*Levels?\s*:\s*(.+)$/i);
      if (suppM) {
        activeTfSubField = null;
        const list = parseStructuredLevelsList(suppM[1]);
        if (list.length > 0) entry.supportLevels = [...(entry.supportLevels || []), ...list];
        continue;
      }
      const resM = effectiveLine.match(/^Resistance\s*Levels?\s*:\s*(.+)$/i);
      if (resM) {
        activeTfSubField = null;
        const list = parseStructuredLevelsList(resM[1]);
        if (list.length > 0) entry.resistanceLevels = [...(entry.resistanceLevels || []), ...list];
        continue;
      }
      const liqM = effectiveLine.match(/^Liquidity\s*Levels?\s*:\s*(.+)$/i);
      if (liqM) {
        activeTfSubField = null;
        const list = parseStructuredLevelsList(liqM[1]);
        if (list.length > 0) entry.liquidityLevels = [...(entry.liquidityLevels || []), ...list];
        continue;
      }

      const noteMatch = effectiveLine.match(/^(?:Note|Notes|Summary|Commentary)\s*:\s*(.+)$/i);
      if (noteMatch) {
        activeTfSubField = 'note';
        const v = cleanDashEmpty(noteMatch[1]);
        if (v) entry.note = entry.note ? `${entry.note}\n${v}` : v;
        continue;
      }

      // Wrapped multi-line continuations inside active timeframe subfields
      if (activeTfSubField === 'personal_bias') {
        const v = cleanDashEmpty(line);
        if (v) entry.personalBiasNotes = entry.personalBiasNotes ? `${entry.personalBiasNotes} ${v}` : v;
        continue;
      }
      if (activeTfSubField === 'fractal_note') {
        const v = cleanDashEmpty(line);
        if (v) entry.fractalInterpretation = entry.fractalInterpretation ? `${entry.fractalInterpretation} ${v}` : v;
        continue;
      }
      if (activeTfSubField === 'note') {
        const v = cleanDashEmpty(line);
        if (v) entry.note = entry.note ? `${entry.note} ${v}` : v;
        continue;
      }
    }

    // 9. Outside Retail Strategy section, catch explicit Pattern:/Indicator: prefixes & heuristic observations
    const isExplicitRetailLine = /^(?:Chart\s*Pattern|Pattern|Indicator)\s*[:|-]/i.test(line);
    if (section !== 'liquidity' && section !== 'watchlist' && (isExplicitRetailLine || activeTfSubField === null)) {
      const matchedPattern = CHART_PATTERN_PRESETS.find(
        (preset) =>
          preset !== 'Custom' &&
          new RegExp(`\\b${preset.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`, 'i').test(line)
      );
      const matchedIndicator = RETAIL_INDICATOR_PRESETS.find((preset) => {
        if (preset === 'Custom') return false;
        if (preset === 'Moving Average / EMA / SMA') {
          return /\b(?:Moving Average|EMA|SMA)\b/i.test(line);
        }
        return new RegExp(`\\b${preset.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`, 'i').test(line);
      });

      if (
        matchedPattern ||
        (matchedIndicator &&
          (profile === 'retail_strategy' ||
            isExplicitRetailLine ||
            /\b(?:RSI|MACD|EMA|SMA|VWAP|ATR|ADX|Bollinger|Stochastic)\b/i.test(line)))
      ) {
        const isPattern = Boolean(matchedPattern);
        const detectLineTf = detectTimeframeToken(line);
        const tf = detectLineTf?.timeframe || activeTf || '4H';
        const interp = parseBiasToken(line);
        let recordedVal: string | undefined;
        let configVal: string | undefined;
        if (!isPattern) {
          const valMatch = line.match(
            /(?:value|reading|=|:)\s*(-?\d+(?:\.\d+)?(?:\s*\/\s*-?\d+(?:\.\d+)?)?)/i
          );
          if (valMatch) recordedVal = valMatch[1].trim();
          const cfgMatch = line.match(/\(([^)]{1,24})\)/);
          if (cfgMatch && /\d/.test(cfgMatch[1])) configVal = cfgMatch[1].trim();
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
          interpretation:
            interp === 'Bullish' || interp === 'Bearish' || interp === 'Neutral' ? interp : '',
          configuration: configVal,
          recordedValue: recordedVal,
          notes: line,
          confidence:
            profile === 'retail_strategy' && extractionMethod === 'pdf_text' ? 'high' : 'medium',
          uncertaintyReason: uncertainty,
          pageRef,
        });
        continue;
      }
    }

    // 10. Clean decorative dividers; log genuinely unmapped lines for user transparency
    if (/^[-=_•*]{3,}$/.test(line) || /^(?:None recorded|No trades recorded\.?)$/i.test(line)) {
      continue;
    }
    if (section === 'liquidity' || section === 'watchlist' || section === 'opening_candles') {
      unmappedNotes.push(`[Page ${pageRef}] ${line}`);
    } else if (section === 'timeframe' && activeTf && activeTfSubField !== null) {
      // Unlabeled continuation line inside an active subfield within a TF
      const entry = ensureTfEntry(activeTf, pageRef);
      const v = cleanDashEmpty(line);
      if (v) entry.note = entry.note ? `${entry.note}\n${v}` : v;
    } else {
      unmappedNotes.push(`[Page ${pageRef}] ${line}`);
    }
  }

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
    extractedImages,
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

  // Never auto-attach images silently — default every extracted image to 'none' (manual assignment)
  const imageAssignments: Record<string, ImportImageTarget> = {};
  (proposal.extractedImages || []).forEach((img) => {
    imageAssignments[img.tempId] = { kind: 'none' };
  });

  return {
    metadataMode: 'fill_empty',
    selectedMetadataKeys,
    timeframeModes,
    scenarioResolutions,
    retailStrategyMode: proposal.retailStrategies.length > 0 ? 'add' : 'skip',
    selectedRetailTempIds: proposal.retailStrategies.map((r) => r.tempId),
    imageAssignments,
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

function toDeepLevelEntries(
  levels: string[] | undefined,
  prefix: string,
  now: number
): DeepLevelEntry[] {
  if (!levels || levels.length === 0) return [];
  return levels.map((lvl, idx) => ({
    id: `${prefix}_${now}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
    level: lvl,
    note: '',
  }));
}

export function applyImportProposalToDraft(
  currentDraft: AnalysisData,
  proposal: DocumentImportProposal,
  selection: ImportSelectionConfig,
  visibilityConfig?: WorkspaceVisibilityConfig | null,
  assignedImageIdsByTempId: Record<string, string> = {}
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

  const ensureTfPatchList = (tf: TimeframeId, existedBefore: boolean) => {
    let existing = timeframePatches.find((p) => p.timeframe === tf);
    if (!existing) {
      existing = { timeframe: tf, existedBefore, fieldPatches: [] };
      timeframePatches.push(existing);
    }
    return existing.fieldPatches;
  };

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
    tryApplyScalar('personalBiasNotes', proposedTf.personalBiasNotes);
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

    if (proposedTf.priceLocation || proposedTf.priceLocationRange) {
      const beforePl = deepClone(currentTf.priceLocation);
      const nextLoc =
        mode === 'replace' || isEmptyString(beforePl?.location)
          ? proposedTf.priceLocation || beforePl?.location || ''
          : beforePl?.location || '';
      const nextRange =
        mode === 'replace' || isEmptyString(beforePl?.levelRange)
          ? proposedTf.priceLocationRange || beforePl?.levelRange || ''
          : beforePl?.levelRange || '';
      if (nextLoc !== (beforePl?.location || '') || nextRange !== (beforePl?.levelRange || '')) {
        const nextPl = { location: nextLoc as PriceLocation, levelRange: nextRange };
        currentTf.priceLocation = nextPl;
        fieldPatches.push({ field: 'priceLocation', beforeValue: beforePl, afterValue: nextPl });
        appliedFieldKeys.push(`timeframes.${tf}.priceLocation`);
      }
    }

    if (
      proposedTf.swingDirection ||
      proposedTf.swingConfirmation ||
      proposedTf.swingHigh ||
      proposedTf.swingLow ||
      proposedTf.swingBosAt
    ) {
      const beforeSwing = deepClone(currentTf.swing);
      const baseSwing = beforeSwing || createEmptyTimeframeData(tf).swing;
      const nextSwing = {
        ...baseSwing,
        direction:
          mode === 'replace' || isEmptyString(baseSwing.direction)
            ? proposedTf.swingDirection || baseSwing.direction
            : baseSwing.direction,
        confirmation:
          mode === 'replace' || isEmptyString(baseSwing.confirmation)
            ? proposedTf.swingConfirmation || baseSwing.confirmation
            : baseSwing.confirmation,
        high:
          mode === 'replace' || isEmptyString(baseSwing.high)
            ? proposedTf.swingHigh || baseSwing.high
            : baseSwing.high,
        low:
          mode === 'replace' || isEmptyString(baseSwing.low)
            ? proposedTf.swingLow || baseSwing.low
            : baseSwing.low,
        bosAt:
          mode === 'replace' || isEmptyString(baseSwing.bosAt)
            ? proposedTf.swingBosAt || baseSwing.bosAt
            : baseSwing.bosAt,
      };
      if (JSON.stringify(beforeSwing) !== JSON.stringify(nextSwing)) {
        currentTf.swing = nextSwing;
        fieldPatches.push({ field: 'swing', beforeValue: beforeSwing, afterValue: nextSwing });
        appliedFieldKeys.push(`timeframes.${tf}.swing`);
      }
    }

    if (
      proposedTf.internalDirection ||
      proposedTf.internalConfirmation ||
      proposedTf.internalHigh ||
      proposedTf.internalLow ||
      proposedTf.internalIbosAt
    ) {
      const beforeInternal = deepClone(currentTf.internal);
      const baseInternal = beforeInternal || createEmptyTimeframeData(tf).internal;
      const nextInternal = {
        ...baseInternal,
        direction:
          mode === 'replace' || isEmptyString(baseInternal.direction)
            ? proposedTf.internalDirection || baseInternal.direction
            : baseInternal.direction,
        confirmation:
          mode === 'replace' || isEmptyString(baseInternal.confirmation)
            ? proposedTf.internalConfirmation || baseInternal.confirmation
            : baseInternal.confirmation,
        high:
          mode === 'replace' || isEmptyString(baseInternal.high)
            ? proposedTf.internalHigh || baseInternal.high
            : baseInternal.high,
        low:
          mode === 'replace' || isEmptyString(baseInternal.low)
            ? proposedTf.internalLow || baseInternal.low
            : baseInternal.low,
        ibosAt:
          mode === 'replace' || isEmptyString(baseInternal.ibosAt)
            ? proposedTf.internalIbosAt || baseInternal.ibosAt
            : baseInternal.ibosAt,
      };
      if (JSON.stringify(beforeInternal) !== JSON.stringify(nextInternal)) {
        currentTf.internal = nextInternal;
        fieldPatches.push({ field: 'internal', beforeValue: beforeInternal, afterValue: nextInternal });
        appliedFieldKeys.push(`timeframes.${tf}.internal`);
      }
    }

    if (
      proposedTf.fractalDirection ||
      proposedTf.fractalConfirmation ||
      proposedTf.fractalBosAt ||
      proposedTf.fractalSwingRelation ||
      proposedTf.fractalInterpretation
    ) {
      const beforeFractal = deepClone(currentTf.fractal);
      const baseFractal = beforeFractal || createEmptyTimeframeData(tf).fractal;
      const nextFractal = {
        ...baseFractal,
        direction:
          mode === 'replace' || isEmptyString(baseFractal.direction)
            ? proposedTf.fractalDirection || baseFractal.direction
            : baseFractal.direction,
        confirmation:
          mode === 'replace' || isEmptyString(baseFractal.confirmation)
            ? proposedTf.fractalConfirmation || baseFractal.confirmation
            : baseFractal.confirmation,
        fractalBosAt:
          mode === 'replace' || isEmptyString(baseFractal.fractalBosAt)
            ? proposedTf.fractalBosAt || baseFractal.fractalBosAt
            : baseFractal.fractalBosAt,
        swingRelation:
          mode === 'replace' || !baseFractal.swingRelation
            ? proposedTf.fractalSwingRelation || baseFractal.swingRelation
            : baseFractal.swingRelation,
        interpretation:
          mode === 'replace' || isEmptyString(baseFractal.interpretation)
            ? proposedTf.fractalInterpretation || baseFractal.interpretation
            : baseFractal.interpretation,
      };
      if (JSON.stringify(beforeFractal) !== JSON.stringify(nextFractal)) {
        currentTf.fractal = nextFractal;
        fieldPatches.push({ field: 'fractal', beforeValue: beforeFractal, afterValue: nextFractal });
        appliedFieldKeys.push(`timeframes.${tf}.fractal`);
      }
    }

    const levelFieldPairs: Array<[keyof TimeframeData, string[] | undefined, string]> = [
      ['supplyLevels', proposedTf.supplyLevels, 'sup'],
      ['demandLevels', proposedTf.demandLevels, 'dem'],
      ['supportLevels', proposedTf.supportLevels, 'supp'],
      ['resistanceLevels', proposedTf.resistanceLevels, 'res'],
      ['liquidityLevels', proposedTf.liquidityLevels, 'liq'],
    ];
    for (const [fieldKey, list, prefix] of levelFieldPairs) {
      if (!list || list.length === 0) continue;
      const beforeList = deepClone((currentTf[fieldKey] as DeepLevelEntry[] | undefined) || []);
      if (mode === 'replace' || beforeList.length === 0) {
        const nextList = toDeepLevelEntries(list, prefix, now);
        (currentTf as any)[fieldKey] = nextList;
        fieldPatches.push({ field: fieldKey, beforeValue: beforeList, afterValue: nextList });
        appliedFieldKeys.push(`timeframes.${tf}.${String(fieldKey)}`);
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

  // 3. Scenarios (track map from proposed tempId -> final scenario id for image assignments)
  const scenarioTempIdToFinalId: Record<string, string> = {};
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
          strategy: sc.strategy || beforeScenario.strategy,
          description: sc.description || beforeScenario.description,
          entryConditions: sc.entryConditions || beforeScenario.entryConditions,
          invalidationConditions: sc.invalidationConditions || beforeScenario.invalidationConditions,
          updatedAt: now,
        };
        nextDraft.scenarios![existingIdx] = updatedScenario;
        scenarioTempIdToFinalId[sc.tempId] = beforeScenario.id;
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
      strategy: sc.strategy || '',
      createdAt: now,
      updatedAt: now,
    };
    nextDraft.scenarios!.push(createdScenario);
    scenarioTempIdToFinalId[sc.tempId] = newScenarioId;
    addedScenarioIds.push(newScenarioId);
    appliedFieldKeys.push(`scenarios.add.${newScenarioId}`);
  });

  // 4. Retail Strategies
  const retailTempIdToFinalId: Record<string, string> = {};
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
        volumeOrConfirmation: rs.volumeOrConfirmation,
        targetOrInvalidationNotes: rs.targetOrInvalidationNotes,
        notes: rs.notes,
        isSaved: true,
        createdAt: now,
        updatedAt: now,
      };
      nextDraft.retailStrategies!.push(entry);
      retailTempIdToFinalId[rs.tempId] = newRsId;
      addedRetailStrategyIds.push(newRsId);
      appliedFieldKeys.push(`retailStrategies.${newRsId}`);
    });
    if (addedRetailStrategyIds.length > 0 && vis.otherSections?.retailStrategy === false) {
      hiddenAppliedCount++;
    }
  }

  // 5. Explicitly Assigned Extracted Images (never auto-assigned)
  const assignments = selection.imageAssignments || {};
  for (const img of proposal.extractedImages || []) {
    const target = assignments[img.tempId];
    if (!target || target.kind === 'none') continue;

    if (target.kind === 'timeframe') {
      const tf = target.timeframe;
      const assignedId = assignedImageIdsByTempId[img.tempId];
      if (!assignedId) continue;
      const existedBefore = Boolean(nextDraft.timeframes[tf]);
      const currentTf = nextDraft.timeframes[tf]
        ? deepClone(nextDraft.timeframes[tf]!)
        : createEmptyTimeframeData(tf);
      const beforeImgId = currentTf.chartImageId;
      currentTf.chartImageId = assignedId;
      nextDraft.timeframes[tf] = currentTf;
      const patches = ensureTfPatchList(tf, existedBefore);
      patches.push({ field: 'chartImageId', beforeValue: beforeImgId, afterValue: assignedId });
      appliedFieldKeys.push(`timeframes.${tf}.chartImageId`);
    } else if (target.kind === 'scenario') {
      const resolvedId =
        scenarioTempIdToFinalId[target.scenarioTempIdOrId] || target.scenarioTempIdOrId;
      const scIdx = nextDraft.scenarios!.findIndex((s) => s.id === resolvedId);
      if (scIdx >= 0) {
        const scObj = nextDraft.scenarios![scIdx];
        const attach: ImageAttachment = {
          id: assignedImageIdsByTempId[img.tempId] || `img_${now}_${img.tempId}`,
          name: img.suggestedLabel || `Imported Page ${img.pageRef}.jpg`,
          dataUrl: img.dataUrl,
          createdAt: now,
        };
        scObj.images = [...(scObj.images || []), attach];
        appliedFieldKeys.push(`scenarios.${resolvedId}.images.${attach.id}`);
      }
    } else if (target.kind === 'retail') {
      const resolvedRsId = retailTempIdToFinalId[target.retailTempId] || target.retailTempId;
      const rsIdx = nextDraft.retailStrategies!.findIndex((r) => r.id === resolvedRsId);
      const assignedId = assignedImageIdsByTempId[img.tempId];
      if (rsIdx >= 0 && assignedId) {
        nextDraft.retailStrategies![rsIdx].chartImageId = assignedId;
        appliedFieldKeys.push(`retailStrategies.${resolvedRsId}.chartImageId`);
      }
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

  // 3. Revert scenarios
  const addedSet = new Set(undoRecord.addedScenarioIds);
  reverted.scenarios = reverted.scenarios.filter((s) => !addedSet.has(s.id));

  const scenarioImportKeys: Array<
    'label' | 'direction' | 'description' | 'entryConditions' | 'invalidationConditions' | 'strategy'
  > = ['label', 'direction', 'description', 'entryConditions', 'invalidationConditions', 'strategy'];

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
