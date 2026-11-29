import { jsPDF } from 'jspdf';
import {
  ALL_TIMEFRAME_ORDER,
  EXTENDED_TIMEFRAME_ORDER,
  FinalReviewSnapshot,
  ReportPresentationConfig,
  ReviewAmendment,
  SavedReport,
  TIMEFRAME_ORDER,
  TimeframeId,
  getAlignmentTimeframes,
  getPersonalBiasLabel,
  getTimeframeDisplayLabel,
  isHigherPersonalBiasTimeframe,
  normalizeStructureDirectionAndConfirmation,
} from '../types/journal';
import {
  calculateOverallAlignment,
  findMatchingValues,
  formatSetupValidityBadge,
  isDeepAnalysisAligned,
  isTimeframeDataPopulated,
} from '../utils/analysisUtils';
import { exportBlobOrDownload } from '../utils/nativeExport';
import { getChartImageUrl } from './cloudSync';
import { getImage } from './db';

export type PdfExportStyle = 'minimal' | 'emerald' | 'dark';

export interface ExportPdfOptions {
  report: SavedReport;
  imagesMap?: Record<string, string>; // imgId or tf -> dataUrl/blobUrl
  presentationConfig?: ReportPresentationConfig;
  style?: PdfExportStyle; // Defaults to 'minimal' (Minimal Journal)
  userId?: string | null;
}

export interface PdfThemePalette {
  style: PdfExportStyle;
  displayName: string;
  isDark: boolean;
  pageBg: [number, number, number];
  primaryText: [number, number, number];
  secondaryText: [number, number, number];
  headingText: [number, number, number];
  accentText: [number, number, number];
  warningText: [number, number, number];
  dividerColor: [number, number, number];
  headerRuleColor: [number, number, number];
  sectionFill: [number, number, number];
  cardBorder: [number, number, number];
}

export const PDF_THEMES: Record<PdfExportStyle, PdfThemePalette> = {
  minimal: {
    style: 'minimal',
    displayName: 'Minimal Journal',
    isDark: false,
    pageBg: [255, 255, 255],
    primaryText: [15, 23, 42], // #0f172a
    secondaryText: [100, 116, 139], // #64748b
    headingText: [30, 41, 59], // #1e293b
    accentText: [15, 23, 42], // #0f172a
    warningText: [185, 28, 28], // #b91c1c
    dividerColor: [226, 232, 240], // #e2e8f0
    headerRuleColor: [15, 23, 42],
    sectionFill: [248, 250, 252], // #f8fafc
    cardBorder: [226, 232, 240],
  },
  emerald: {
    style: 'emerald',
    displayName: 'Emerald',
    isDark: false,
    pageBg: [255, 255, 255],
    primaryText: [15, 23, 42], // #0f172a
    secondaryText: [100, 116, 139], // #64748b
    headingText: [6, 95, 70], // #065f46 deep emerald
    accentText: [4, 120, 87], // #047857 emerald
    warningText: [185, 28, 28], // #b91c1c
    dividerColor: [209, 250, 229], // #d1fae5
    headerRuleColor: [6, 95, 70],
    sectionFill: [236, 253, 245], // #ecfdf5 soft emerald tint
    cardBorder: [167, 243, 208], // #a7f3d0
  },
  dark: {
    style: 'dark',
    displayName: 'Dark Trading Desk',
    isDark: true,
    pageBg: [15, 23, 42], // #0f172a charcoal
    primaryText: [248, 250, 252], // #f8fafc
    secondaryText: [148, 163, 184], // #94a3b8
    headingText: [56, 189, 248], // #38bdf8 cyan
    accentText: [52, 211, 153], // #34d399 emerald
    warningText: [248, 113, 113], // #f87171 coral
    dividerColor: [51, 65, 85], // #334155
    headerRuleColor: [56, 189, 248],
    sectionFill: [30, 41, 59], // #1e293b dark card fill
    cardBorder: [51, 65, 85],
  },
};

const TIMEFRAME_DISPLAY_NAMES: Record<string, string> = {
  '1Y': '1-YEAR',
  '6MO': '6-MONTH',
  '3MO': '3-MONTH',
  Monthly: 'MONTHLY',
  '2W': '2-WEEK',
  Weekly: 'WEEKLY',
  '3D': '3-DAY',
  Daily: 'DAILY',
  '12H': '12-HOUR',
  '8H': '8-HOUR',
  '6H': '6-HOUR',
  '4H': '4-HOUR',
  '3H': '3-HOUR',
  '2H': '2-HOUR',
  '1H': '1-HOUR',
  '45MIN': '45-MIN',
  '30MIN': '30-MIN',
  '15M': '15-MINUTE',
  '10MIN': '10-MIN',
  '5M': '5-MINUTE',
  '3MIN': '3-MIN',
  '2MIN': '2-MIN',
  '1M': '1-MINUTE',
};

/**
 * Normalizes non-WinAnsi Unicode glyphs (arrows, math symbols, curly quotes, unsupported symbols)
 * so jsPDF's built-in Helvetica font never renders corrupted characters across Minimal, Emerald, or Dark themes.
 * Keeps valid Windows-1252 punctuation like bullet (•), middle dot (·), en-dash (–), and em-dash (—).
 */
export function sanitizePdfText(input: string | undefined | null): string {
  if (input === undefined || input === null) return '';
  let out = String(input)
    .replace(/\u2192|\u279C|\u2794|\u21D2/g, '->')
    .replace(/\u2190|\u21D0/g, '<-')
    .replace(/\u2194|\u21D4/g, '<->')
    .replace(/\u2191/g, '(up)')
    .replace(/\u2193/g, '(down)')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u2260/g, '!=')
    .replace(/\u2248/g, '~=')
    .replace(/[\u2713\u2714]/g, '[ok]')
    .replace(/[\u2717\u2718\u2715]/g, '[x]')
    .replace(/\u26A0/g, '[!]')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');

  // Valid Windows-1252 printable chars above U+00FF (includes • U+2022, – U+2013, — U+2014, ™ U+2122, etc.)
  const WIN1252_EXTRA = new Set([
    0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039,
    0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122,
    0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
  ]);

  let cleaned = '';
  for (const ch of out) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      cp === 0x09 ||
      cp === 0x0a ||
      cp === 0x0d ||
      (cp >= 0x20 && cp <= 0x7e) ||
      (cp >= 0xa0 && cp <= 0xff) ||
      WIN1252_EXTRA.has(cp)
    ) {
      cleaned += ch;
    } else if (cp > 0xff) {
      cleaned += ' ';
    }
  }
  return cleaned;
}

function installPdfTextSanitizer(doc: jsPDF): void {
  const sanitizeArg = (text: any): any => {
    if (typeof text === 'string') return sanitizePdfText(text);
    if (Array.isArray(text)) return text.map((t) => (typeof t === 'string' ? sanitizePdfText(t) : t));
    return text;
  };
  const origText = doc.text.bind(doc);
  const origSplit = doc.splitTextToSize.bind(doc);
  const origWidth = doc.getTextWidth.bind(doc);

  (doc as any).text = (text: any, x: number, y: number, options?: any, transform?: any) =>
    origText(sanitizeArg(text), x, y, options, transform);
  (doc as any).splitTextToSize = (text: string, maxLen: number, options?: any) =>
    origSplit(sanitizePdfText(text), maxLen, options);
  (doc as any).getTextWidth = (text: string) => origWidth(sanitizePdfText(text));
}

function buildSanitizedPdfSchemaKeywords(report: SavedReport): string {
  try {
    const cleanTimeframes: Record<string, any> = {};
    for (const tf of ALL_TIMEFRAME_ORDER) {
      const d = report.timeframes?.[tf];
      if (!d || !isTimeframeDataPopulated(d)) continue;
      cleanTimeframes[tf] = {
        overallBias: d.overallBias || '',
        biasSpecific: d.biasSpecific || '',
        personalBiasNotes: d.personalBiasNotes || '',
        priceLocation: d.priceLocation
          ? { location: d.priceLocation.location || '', levelRange: d.priceLocation.levelRange || '' }
          : undefined,
        pmh: d.pmh || '',
        pml: d.pml || '',
        pwh: d.pwh || '',
        pwl: d.pwl || '',
        pdh: d.pdh || '',
        pdl: d.pdl || '',
        swing: d.swing
          ? {
              direction: d.swing.direction || '',
              confirmation: d.swing.confirmation || '',
              high: d.swing.high || '',
              low: d.swing.low || '',
              bosAt: d.swing.bosAt || '',
            }
          : undefined,
        internal: d.internal
          ? {
              direction: d.internal.direction || '',
              confirmation: d.internal.confirmation || '',
              high: d.internal.high || '',
              low: d.internal.low || '',
              ibosAt: d.internal.ibosAt || '',
            }
          : undefined,
        fractal: d.fractal
          ? {
              direction: d.fractal.direction || '',
              confirmation: d.fractal.confirmation || '',
              fractalBosAt: d.fractal.fractalBosAt || '',
              swingRelation: d.fractal.swingRelation || undefined,
              interpretation: d.fractal.interpretation || '',
            }
          : undefined,
        supplyLevels: (d.supplyLevels || []).map((l) => ({ level: l.level, note: l.note })),
        demandLevels: (d.demandLevels || []).map((l) => ({ level: l.level, note: l.note })),
        supportLevels: (d.supportLevels || []).map((l) => ({ level: l.level, note: l.note })),
        resistanceLevels: (d.resistanceLevels || []).map((l) => ({ level: l.level, note: l.note })),
        liquidityLevels: (d.liquidityLevels || []).map((l) => ({ level: l.level, note: l.note })),
        note: d.note || '',
      };
    }

    const payload = {
      version: 'ABMAX_SCHEMA_V1',
      pair: report.pair,
      date: report.date,
      session: report.session,
      time: report.time || '',
      timezone: report.timezone || '',
      analysisTiming: report.analysisTiming || 'On time',
      title: report.title || '',
      overallNotes: report.overallNotes || '',
      crossedLiquidity: report.crossedLiquidity || [],
      majorLiquidityWatchlist: report.majorLiquidityWatchlist || '',
      openingCandles: (report.openingCandles || []).map((oc) => ({
        session: oc.session,
        level: oc.level,
      })),
      timeframes: cleanTimeframes,
      scenarios: (report.scenarios || []).map((sc) => ({
        label: sc.label || '',
        direction: sc.direction || '',
        grade: sc.grade || '',
        strategy: sc.strategy || sc.strategySnapshot?.name || '',
        description: sc.description || '',
        entryConditions: sc.entryConditions || '',
        invalidationConditions: sc.invalidationConditions || '',
      })),
      retailStrategies: (report.retailStrategies || []).map((rs) => ({
        type: rs.type,
        presetKey: rs.presetKey,
        title: rs.title,
        timeframe: rs.timeframe,
        interpretation: rs.interpretation || '',
        configuration: rs.configuration || '',
        recordedValue: rs.recordedValue || '',
        signalOrCondition: rs.signalOrCondition || '',
        necklineOrTrigger: rs.necklineOrTrigger || '',
        keyZoneOrBoundary: rs.keyZoneOrBoundary || '',
        breakoutStatus: rs.breakoutStatus || '',
        notes: rs.notes || '',
      })),
    };
    return `ABMAX_SCHEMA_V1:${encodeURIComponent(JSON.stringify(payload))}`;
  } catch {
    return 'ABMAX Analysis';
  }
}

/**
 * Resolves accessible, high-contrast status colors across Minimal, Emerald, and Dark Trading Desk.
 * Bullish/Buy/Win: Emerald Green
 * Bearish/Sell/Loss: Crimson/Coral Red
 * Neutral/Breakeven: Slate Gray
 * Waiting/Not Sure/Open: Warm Amber
 */
export function getPdfStatusColor(
  status: string | undefined | null,
  isDark: boolean
): [number, number, number] {
  if (!status) return isDark ? [148, 163, 184] : [71, 85, 105];
  const s = status.trim().toLowerCase();
  if (s.includes('bull') || s === 'buy' || s === 'win') {
    return isDark ? [52, 211, 153] : [16, 128, 67];
  }
  if (s.includes('bear') || s === 'sell' || s === 'loss') {
    return isDark ? [248, 113, 113] : [197, 34, 31];
  }
  if (s.includes('neut') || s === 'breakeven') {
    return isDark ? [148, 163, 184] : [71, 85, 105];
  }
  if (s.includes('wait') || s.includes('not sure') || s === 'open' || s.includes('incomplet')) {
    return isDark ? [251, 191, 36] : [180, 83, 9];
  }
  return isDark ? [248, 250, 252] : [15, 23, 42];
}

/**
 * Pre-fetches and resolves all chart images attached to the report.
 * Checks imagesMap, IndexedDB, and Supabase cloud signed URLs.
 */
export async function resolveAllReportImages(
  report: SavedReport,
  userId?: string | null,
  initialMap: Record<string, string> = {}
): Promise<Record<string, string>> {
  const resolved: Record<string, string> = { ...initialMap };

  // 1. Timeframe charts (core + extended)
  const tfKeys = Array.from(
    new Set([...ALL_TIMEFRAME_ORDER, ...Object.keys(report.timeframes || {})])
  );
  for (const tf of tfKeys) {
    const tfData = (report.timeframes as Record<string, { chartImageId?: string } | undefined>)?.[tf];
    if (tfData?.chartImageId) {
      const imgId = tfData.chartImageId;
      if (!resolved[imgId] && !resolved[tf]) {
        try {
          const url = await getChartImageUrl(userId || null, imgId);
          if (url) {
            resolved[imgId] = url;
            resolved[tf] = url;
          } else {
            const local = await getImage(imgId);
            if (local) {
              resolved[imgId] = local;
              resolved[tf] = local;
            }
          }
        } catch {
          // Handled honestly during render
        }
      } else if (resolved[tf] && !resolved[imgId]) {
        resolved[imgId] = resolved[tf];
      }
    }
  }

  // 1B. Retail Strategy charts
  if (report.retailStrategies && report.retailStrategies.length > 0) {
    for (const entry of report.retailStrategies) {
      if (entry.chartImageId && !resolved[entry.chartImageId]) {
        try {
          const url = await getChartImageUrl(userId || null, entry.chartImageId);
          if (url) {
            resolved[entry.chartImageId] = url;
          } else {
            const local = await getImage(entry.chartImageId);
            if (local) {
              resolved[entry.chartImageId] = local;
            }
          }
        } catch {
          // Handled cleanly during render
        }
      }
    }
  }

  // 2. Scenario images
  if (report.scenarios) {
    for (const sc of report.scenarios) {
      const scImages = sc.images;
      if (scImages && scImages.length > 0) {
        for (const img of scImages) {
          if (img.dataUrl && img.id && !resolved[img.id]) {
            resolved[img.id] = img.dataUrl;
          }
        }
      }
    }
  }

  // 3. Trade images
  if (report.trades) {
    for (const trd of report.trades) {
      const trdImages = trd.images;
      if (trdImages && trdImages.length > 0) {
        for (const img of trdImages) {
          if (img.dataUrl && img.id && !resolved[img.id]) {
            resolved[img.id] = img.dataUrl;
          }
        }
      }
    }
  }

  return resolved;
}

/**
 * Detects the jsPDF image format from a data URL or filename.
 */
export function detectPdfImageFormat(src: string): 'PNG' | 'WEBP' | 'JPEG' {
  const lower = src.slice(0, 40).toLowerCase();
  if (lower.startsWith('data:image/png') || lower.endsWith('.png')) return 'PNG';
  if (lower.startsWith('data:image/webp') || lower.endsWith('.webp')) return 'WEBP';
  return 'JPEG';
}

/**
 * Decodes natural pixel width/height from base64 PNG or JPEG headers when DOM Image is unavailable.
 */
function parseRasterDimensionsFromDataUrl(src: string): { width: number; height: number } | null {
  try {
    const commaIdx = src.indexOf(',');
    if (commaIdx === -1 || !src.slice(0, commaIdx).includes('base64')) return null;
    const b64 = src.slice(commaIdx + 1, commaIdx + 4096);
    const binStr = atob(b64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }

    // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16..19, height@20..23
    if (
      bytes.length >= 24 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
      const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
      if (width > 0 && height > 0) return { width, height };
    }

    // JPEG signature: FF D8
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = bytes[i + 1];
        // SOF0 (0xC0) or SOF2 (0xC2)
        if (marker === 0xc0 || marker === 0xc2) {
          const height = (bytes[i + 5] << 8) | bytes[i + 6];
          const width = (bytes[i + 7] << 8) | bytes[i + 8];
          if (width > 0 && height > 0) return { width, height };
          break;
        }
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
  } catch {
    // Fallback below
  }
  return null;
}

/**
 * Calculates natural dimensions of an image in mm preserving aspect ratio.
 */
export function getPdfImageDimensions(
  src: string,
  maxW: number,
  maxH: number
): Promise<{ width: number; height: number; error: boolean }> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.Image) {
      const parsed = parseRasterDimensionsFromDataUrl(src);
      if (parsed) {
        const aspect = parsed.width / parsed.height;
        let renderW = maxW;
        let renderH = renderW / aspect;
        if (renderH > maxH) {
          renderH = maxH;
          renderW = renderH * aspect;
        }
        resolve({ width: renderW, height: renderH, error: false });
      } else {
        const fallbackH = Math.min(maxH, maxW * 0.5625);
        resolve({ width: maxW, height: fallbackH, error: false });
      }
      return;
    }
    const img = new Image();
    img.onload = () => {
      const naturalW = img.naturalWidth || 800;
      const naturalH = img.naturalHeight || 600;
      const aspect = naturalW / naturalH;

      let renderW = maxW;
      let renderH = renderW / aspect;

      if (renderH > maxH) {
        renderH = maxH;
        renderW = renderH * aspect;
      }

      resolve({ width: renderW, height: renderH, error: false });
    };
    img.onerror = () => {
      resolve({ width: maxW, height: maxH, error: true });
    };
    img.src = src;
  });
}

/**
 * Generates an A4 portrait PDF Blob with selectable text and presentation theme.
 * Defaults to 'minimal' (Minimal Journal). Content is 100% identical across all three styles.
 */
export async function generateReportPdfBlob({
  report,
  imagesMap = {},
  presentationConfig,
  style = 'minimal',
  userId,
}: ExportPdfOptions): Promise<{ blob: Blob; filename: string; doc: jsPDF; style: PdfExportStyle }> {
  const theme = PDF_THEMES[style] || PDF_THEMES.minimal;

  // Fully resolve all available images from storage / cache
  const allImages = await resolveAllReportImages(report, userId, imagesMap);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  installPdfTextSanitizer(doc);
  doc.setProperties({
    title: sanitizePdfText(report.title?.trim() || `${report.pair} Analysis Report (${report.date})`),
    subject: sanitizePdfText(`ABMAX ${report.pair} ${report.date} ${report.session}`),
    keywords: buildSanitizedPdfSchemaKeywords(report),
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 11;
  const marginY = 12;
  const usableWidth = pageWidth - marginX * 2; // 188 mm
  const usableBottom = pageHeight - marginY - 10; // Reserve room for page numbers

  const alignment = calculateOverallAlignment(
    report.timeframes,
    getAlignmentTimeframes(report.visibilityConfig)
  );
  const matchingValues = findMatchingValues(report.timeframes);

  // Helper to paint page background for dark theme
  const applyPageBackground = () => {
    if (theme.isDark) {
      doc.setFillColor(...theme.pageBg);
      doc.rect(0, 0, pageWidth, pageHeight, 'F');
    }
  };

  // Helper to start a fresh page
  const addNewPage = () => {
    doc.addPage();
    applyPageBackground();
  };

  // Apply background to first page
  applyPageBackground();

  // Helper to draw header
  const drawPageHeader = () => {
    let curY = marginY + 4;

    // Optional Report Title or standard document title with text wrapping to prevent overflow
    if (report.title && report.title.trim()) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(...theme.primaryText);
      const titleLines = doc.splitTextToSize(report.title.trim(), usableWidth * 0.9);
      doc.text(titleLines, marginX, curY);
      curY += titleLines.length * 5.2 + 1;

      doc.setFontSize(9.5);
      doc.setTextColor(...theme.headingText);
      doc.text(`ABMAX | ${report.pair} ANALYSIS  •  ${theme.displayName.toUpperCase()}`, marginX, curY);
      curY += 4.5;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(...theme.headingText);
      doc.text(`ABMAX | ${report.pair} ANALYSIS`, marginX, curY);
      curY += 5.5;
    }

    // Metadata line 1
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...theme.primaryText);

    const timeStr = report.time
      ? `${report.time}${report.timezone ? ` (${report.timezone})` : ''}`
      : '';
    const metaParts = [
      `Date: ${report.date}`,
      `Session: ${report.session}`,
      timeStr ? `Time: ${timeStr}` : '',
      `Timing: ${report.analysisTiming || 'On time'}`,
      `Overall Alignment: ${alignment.label}`,
    ].filter(Boolean);

    const metaLines = doc.splitTextToSize(metaParts.join('   •   '), usableWidth * 0.92);
    doc.text(metaLines, marginX, curY);
    curY += metaLines.length * 3.8 + 0.8;

    // Provenance line
    doc.setFontSize(7.5);
    doc.setTextColor(...theme.secondaryText);
    const provParts: string[] = [];
    if (report.status === 'Modified') {
      provParts.push('Status: Modified Analysis');
    } else {
      provParts.push('Status: Original Analysis');
    }
    if (report.copiedFromId) {
      provParts.push(`Copied from: ${report.copiedFromId}`);
    }
    if (report.createdAt) {
      provParts.push(`Created: ${new Date(report.createdAt).toLocaleString()}`);
    }
    if (report.updatedAt) {
      provParts.push(`Updated: ${new Date(report.updatedAt).toLocaleString()}`);
    }
    provParts.push(`Export Style: ${theme.displayName}`);

    const provLines = doc.splitTextToSize(provParts.join('   ·   '), usableWidth);
    doc.text(provLines, marginX, curY);
    curY += provLines.length * 3.4 + 0.8;

    // Compact Timeframe Alignment Boxes Matching Report Page View:
    const boxGutter = 1.6;
    const alignScopeTfs = getAlignmentTimeframes(report.visibilityConfig);
    const pdfVisibleTfs = ALL_TIMEFRAME_ORDER.filter((tf) => {
      if (report.visibilityConfig?.timeframes && report.visibilityConfig.timeframes[tf] === false) {
        return false;
      }
      if ((TIMEFRAME_ORDER as TimeframeId[]).includes(tf) || alignScopeTfs.includes(tf)) return true;
      return isTimeframeDataPopulated(report.timeframes?.[tf]);
    });
    const perRow = Math.min(8, Math.max(1, pdfVisibleTfs.length));
    const boxWidth = (usableWidth - (perRow - 1) * boxGutter) / perRow;
    const boxHeight = 11.2;
    const rowGap = 1.8;

    pdfVisibleTfs.forEach((tf, idx) => {
      const row = Math.floor(idx / perRow);
      const col = idx % perRow;
      const bx = marginX + col * (boxWidth + boxGutter);
      const by = curY + row * (boxHeight + rowGap);
      const tfData = report.timeframes[tf];
      const bias = tfData?.overallBias || '';
      const biasColor = getPdfStatusColor(bias, theme.isDark);

      // Box background
      doc.setFillColor(...theme.sectionFill);
      doc.setDrawColor(...theme.cardBorder);
      doc.setLineWidth(0.25);
      doc.roundedRect(bx, by, boxWidth, boxHeight, 0.8, 0.8, 'FD');

      // Top bar in status color
      doc.setFillColor(...biasColor);
      doc.rect(bx, by, boxWidth, 0.8, 'F');

      // Timeframe label
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...theme.headingText);
      doc.text(tf, bx + 1.2, by + 3.4);

      // Bias label with explicit text and status color
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(...biasColor);
      const shortBias = bias ? (bias === 'Not sure' ? 'Unset' : bias) : '—';
      doc.text(shortBias, bx + 1.2, by + 6.8);

      // Deep structure indicator if available: S / I / F
      const sNorm = normalizeStructureDirectionAndConfirmation(
        tfData?.swing?.direction,
        tfData?.swing?.confirmation
      );
      const iNorm = normalizeStructureDirectionAndConfirmation(
        tfData?.internal?.direction,
        tfData?.internal?.confirmation
      );
      const fNorm = normalizeStructureDirectionAndConfirmation(
        tfData?.fractal?.direction,
        tfData?.fractal?.confirmation
      );
      const fmtMini = (tag: string, n: ReturnType<typeof normalizeStructureDirectionAndConfirmation>) => {
        if (!n.direction && !n.confirmation) return '';
        const dCh = n.direction ? n.direction.slice(0, 1) : '?';
        const cCh = n.confirmation === 'Waiting' ? '(W)' : '';
        return `${tag}:${dCh}${cCh}`;
      };
      const deepTags = [fmtMini('S', sNorm), fmtMini('I', iNorm), fmtMini('F', fNorm)]
        .filter(Boolean)
        .join(' ');

      if (deepTags) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.2);
        doc.setTextColor(...theme.secondaryText);
        doc.text(deepTags, bx + 1.2, by + 9.8);
      }
    });

    const totalRows = Math.max(1, Math.ceil(pdfVisibleTfs.length / perRow));
    curY += totalRows * boxHeight + (totalRows - 1) * rowGap + 3.5;

    // Separator rule
    doc.setDrawColor(...theme.headerRuleColor);
    doc.setLineWidth(theme.style === 'minimal' ? 0.3 : 0.4);
    doc.line(marginX, curY, marginX + usableWidth, curY);

    return curY + 4;
  };

  const bodyStartY = drawPageHeader();

  // Three-column layout constants
  const gutter = 4;
  const colWidth = (usableWidth - gutter * 2) / 3; // ~60 mm
  const colX = [
    marginX,
    marginX + colWidth + gutter,
    marginX + (colWidth + gutter) * 2,
  ];

  // Helper: check if timeframe has any recorded detail
  const hasTimeframeDetail = (tf: TimeframeId) => {
    const d = report.timeframes[tf];
    if (!d) return false;
    const hasPersonalBias =
      isHigherPersonalBiasTimeframe(tf) && Boolean(d.personalBiasNotes && d.personalBiasNotes.trim());
    const hasBias = Boolean(d.overallBias || d.biasSpecific || hasPersonalBias);
    const sNorm = normalizeStructureDirectionAndConfirmation(d.swing?.direction, d.swing?.confirmation);
    const iNorm = normalizeStructureDirectionAndConfirmation(d.internal?.direction, d.internal?.confirmation);
    const fNorm = normalizeStructureDirectionAndConfirmation(d.fractal?.direction, d.fractal?.confirmation);
    const hasPriceLoc = Boolean(d.priceLocation?.location || d.priceLocation?.levelRange);
    const hasSwing = Boolean(sNorm.direction || sNorm.confirmation || d.swing.high || d.swing.low || d.swing.bosAt);
    const hasInternal = Boolean(
      iNorm.direction || iNorm.confirmation || d.internal.high || d.internal.low || d.internal.ibosAt
    );
    const hasFractal = Boolean(
      fNorm.direction ||
      fNorm.confirmation ||
      d.fractal.fractalBosAt ||
      d.fractal.swingRelation ||
      d.fractal.interpretation?.trim()
    );
    const hasStructuredLevels = Boolean(
      (d.supplyLevels && d.supplyLevels.length > 0) ||
      (d.demandLevels && d.demandLevels.length > 0) ||
      (d.supportLevels && d.supportLevels.length > 0) ||
      (d.resistanceLevels && d.resistanceLevels.length > 0) ||
      (d.liquidityLevels && d.liquidityLevels.length > 0)
    );
    const hasNote = Boolean(d.note && d.note.trim());
    const hasChart = Boolean(d.chartImageId);
    const hasSD = (report.supplyDemandLevels || []).some((sd) => sd.timeframe === tf);
    return (
      hasBias ||
      hasPriceLoc ||
      hasSwing ||
      hasInternal ||
      hasFractal ||
      hasStructuredLevels ||
      hasNote ||
      hasChart ||
      hasSD
    );
  };

  type ColItem =
    | { type: 'heading' | 'body' | 'rule'; text: string }
    | { type: 'personal_bias'; label: string; text: string };

  // Helper to compile timeframe content lines (identical across all styles)
  const getTimeframeLines = (tf: TimeframeId): ColItem[] => {
    const items: ColItem[] = [];
    const d = report.timeframes[tf];
    const tfLabel = TIMEFRAME_DISPLAY_NAMES[tf] || tf.toUpperCase();
    const biasStr = d?.overallBias ? d.overallBias : '—';

    items.push({
      type: 'heading',
      text: `${tfLabel} | ${biasStr}`,
    });

    if (!d || !hasTimeframeDetail(tf)) {
      items.push({ type: 'body', text: 'No detail recorded' });
      items.push({ type: 'rule', text: '' });
      return items;
    }

    // 1. Bias
    if (d.biasSpecific && d.biasSpecific.trim()) {
      items.push({ type: 'body', text: `Bias: ${d.biasSpecific.trim()}` });
    } else if (d.overallBias) {
      items.push({ type: 'body', text: `Bias: ${d.overallBias}` });
    } else {
      items.push({ type: 'body', text: 'Bias: —' });
    }

    // 1B. Personal Higher-Timeframe Bias (Monthly, Weekly, Daily ONLY, bold)
    if (isHigherPersonalBiasTimeframe(tf) && d.personalBiasNotes && d.personalBiasNotes.trim()) {
      items.push({
        type: 'personal_bias',
        label: getPersonalBiasLabel(tf) || 'Personal Bias',
        text: d.personalBiasNotes.trim(),
      });
    }

    // 2. Price Location
    if (d.priceLocation?.location || d.priceLocation?.levelRange) {
      const loc = d.priceLocation.location || '—';
      const range = d.priceLocation.levelRange ? ` (${d.priceLocation.levelRange})` : '';
      items.push({
        type: 'body',
        text: `Price Location: ${loc}${range}`,
      });
    }

    // Previous-Period Levels
    if (tf === 'Monthly' && (d.pmh || d.pml)) {
      const parts: string[] = [];
      if (d.pmh) parts.push(`PMH ${d.pmh}`);
      if (d.pml) parts.push(`PML ${d.pml}`);
      items.push({
        type: 'body',
        text: `Previous Month: ${parts.join(' | ')}`,
      });
    } else if (tf === 'Weekly' && (d.pwh || d.pwl)) {
      const parts: string[] = [];
      if (d.pwh) parts.push(`PWH ${d.pwh}`);
      if (d.pwl) parts.push(`PWL ${d.pwl}`);
      items.push({
        type: 'body',
        text: `Previous Week: ${parts.join(' | ')}`,
      });
    } else if (tf === 'Daily' && (d.pdh || d.pdl)) {
      const parts: string[] = [];
      if (d.pdh) parts.push(`PDH ${d.pdh}`);
      if (d.pdl) parts.push(`PDL ${d.pdl}`);
      items.push({
        type: 'body',
        text: `Previous Day: ${parts.join(' | ')}`,
      });
    }

    // 3. Swing
    const swingNorm = normalizeStructureDirectionAndConfirmation(
      d.swing?.direction,
      d.swing?.confirmation
    );
    const swingHasContent = Boolean(
      swingNorm.direction || swingNorm.confirmation || d.swing.high || d.swing.low || d.swing.bosAt
    );
    if (swingHasContent) {
      const sDir = `${swingNorm.direction || '—'}${swingNorm.confirmation ? ` (${swingNorm.confirmation})` : ''}`;
      const sHigh = d.swing.high ? d.swing.high : '—';
      const sLow = d.swing.low ? d.swing.low : '—';
      const sBos = d.swing.bosAt ? d.swing.bosAt : '—';
      items.push({
        type: 'body',
        text: `Swing: ${sDir} | High ${sHigh} | Low ${sLow} | BOS ${sBos}`,
      });
    }

    // 4. Internal
    const internalNorm = normalizeStructureDirectionAndConfirmation(
      d.internal?.direction,
      d.internal?.confirmation
    );
    const internalHasContent = Boolean(
      internalNorm.direction || internalNorm.confirmation || d.internal.high || d.internal.low || d.internal.ibosAt
    );
    if (internalHasContent) {
      const iDir = `${internalNorm.direction || '—'}${internalNorm.confirmation ? ` (${internalNorm.confirmation})` : ''}`;
      const iHigh = d.internal.high ? d.internal.high : '—';
      const iLow = d.internal.low ? d.internal.low : '—';
      const iBos = d.internal.ibosAt ? d.internal.ibosAt : '—';
      items.push({
        type: 'body',
        text: `Internal: ${iDir} | High ${iHigh} | Low ${iLow} | iBOS ${iBos}`,
      });
    }

    // 5. Fractal (CHoCH)
    const fractalNorm = normalizeStructureDirectionAndConfirmation(
      d.fractal?.direction,
      d.fractal?.confirmation
    );
    const fractalHasContent = Boolean(
      fractalNorm.direction ||
      fractalNorm.confirmation ||
      d.fractal.fractalBosAt ||
      d.fractal.swingRelation ||
      d.fractal.interpretation?.trim()
    );
    if (fractalHasContent) {
      const fDir = `${fractalNorm.direction || '—'}${fractalNorm.confirmation ? ` (${fractalNorm.confirmation})` : ''}`;
      const fBos = d.fractal.fractalBosAt ? d.fractal.fractalBosAt : '—';
      const relStr =
        d.fractal.swingRelation === 'pullback'
          ? ' | Role: Pullback vs Swing'
          : d.fractal.swingRelation === 'main_trend'
          ? ' | Role: Main Trend vs Swing'
          : '';
      items.push({
        type: 'body',
        text: `Fractal (CHoCH): ${fDir} | BOS ${fBos}${relStr}`,
      });
      if (d.fractal.interpretation?.trim()) {
        items.push({
          type: 'body',
          text: `Fractal Note: ${d.fractal.interpretation.trim()}`,
        });
      }
    }

    // 6. Deep alignment (Waiting confirmation never treated as aligned)
    if (swingNorm.direction && internalNorm.direction && fractalNorm.direction) {
      if (isDeepAnalysisAligned(d)) {
        items.push({
          type: 'body',
          text: `Deep alignment: Aligned (${swingNorm.direction})`,
        });
      } else if (
        swingNorm.confirmation === 'Waiting' ||
        internalNorm.confirmation === 'Waiting' ||
        fractalNorm.confirmation === 'Waiting'
      ) {
        items.push({
          type: 'body',
          text: 'Deep alignment: Waiting confirmation',
        });
      } else {
        items.push({
          type: 'body',
          text: 'Deep alignment: Mixed / Divergent',
        });
      }
    }

    // 7. Structured Deep Levels
    if (d.supplyLevels && d.supplyLevels.length > 0) {
      const str = d.supplyLevels.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ');
      items.push({ type: 'body', text: `Supply Levels: ${str}` });
    }
    if (d.demandLevels && d.demandLevels.length > 0) {
      const str = d.demandLevels.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ');
      items.push({ type: 'body', text: `Demand Levels: ${str}` });
    }
    if (d.supportLevels && d.supportLevels.length > 0) {
      const str = d.supportLevels.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ');
      items.push({ type: 'body', text: `Support Levels: ${str}` });
    }
    if (d.resistanceLevels && d.resistanceLevels.length > 0) {
      const str = d.resistanceLevels.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ');
      items.push({ type: 'body', text: `Resistance Levels: ${str}` });
    }
    if (d.liquidityLevels && d.liquidityLevels.length > 0) {
      const str = d.liquidityLevels.map((l) => `${l.level}${l.note ? ` (${l.note})` : ''}`).join(', ');
      items.push({ type: 'body', text: `Liquidity Levels: ${str}` });
    }

    // 8. Supply / Demand (General)
    const sdLevels = (report.supplyDemandLevels || []).filter((sd) => sd.timeframe === tf);
    if (sdLevels.length > 0) {
      const sdStrings = sdLevels.map((sd, i) => {
        const parts: string[] = [];
        if (sd.supply) parts.push(`Supply: ${sd.supply}`);
        if (sd.demand) parts.push(`Demand: ${sd.demand}`);
        return `#${i + 1} ${parts.join(' | ')}`;
      });
      items.push({
        type: 'body',
        text: `Supply / Demand: ${sdStrings.join('; ')}`,
      });
    }

    // 9. Note
    if (d.note && d.note.trim()) {
      items.push({
        type: 'body',
        text: `Note: ${d.note.trim()}`,
      });
    }

    // 10. Attached Chart reference
    if (d.chartImageId) {
      items.push({
        type: 'body',
        text: 'Chart Screenshot: Attached (see Attached Charts section)',
      });
    }

    items.push({ type: 'rule', text: '' });
    return items;
  };

  // Compile Column 1: External Liquidity, Watchlist, Monthly, Weekly, Daily
  const col1Items: ColItem[] = [];
  col1Items.push({ type: 'heading', text: 'EXTERNAL LIQUIDITY' });
  const liq = report.crossedLiquidity || [];
  if (liq.length > 0) {
    col1Items.push({ type: 'body', text: liq.join(', ') });
  } else {
    col1Items.push({ type: 'body', text: 'None recorded' });
  }
  col1Items.push({ type: 'rule', text: '' });

  if (report.majorLiquidityWatchlist && report.majorLiquidityWatchlist.trim()) {
    col1Items.push({ type: 'heading', text: 'MAJOR LIQUIDITY WATCHLIST' });
    col1Items.push({ type: 'body', text: report.majorLiquidityWatchlist.trim() });
    col1Items.push({ type: 'rule', text: '' });
  }

  const isCol1Ext = (tf: TimeframeId) => ['1Y', '6MO', '3MO', '2W', '3D'].includes(tf);
  const isCol2Ext = (tf: TimeframeId) => ['12H', '8H', '6H', '3H', '2H'].includes(tf);
  const isCol3Ext = (tf: TimeframeId) => ['45MIN', '30MIN', '10MIN', '3MIN', '2MIN'].includes(tf);

  EXTENDED_TIMEFRAME_ORDER.forEach((tf) => {
    if (!isTimeframeDataPopulated(report.timeframes?.[tf])) return;
    if (isCol1Ext(tf)) col1Items.push(...getTimeframeLines(tf));
  });
  col1Items.push(...getTimeframeLines('Monthly'));
  col1Items.push(...getTimeframeLines('Weekly'));
  col1Items.push(...getTimeframeLines('Daily'));

  // Compile Column 2: Intraday Higher/Mid (12H..2H if populated, plus 4H, 1H, 15M)
  const col2Items: ColItem[] = [];
  EXTENDED_TIMEFRAME_ORDER.forEach((tf) => {
    if (isCol2Ext(tf) && isTimeframeDataPopulated(report.timeframes?.[tf])) {
      col2Items.push(...getTimeframeLines(tf));
    }
  });
  col2Items.push(...getTimeframeLines('4H'));
  col2Items.push(...getTimeframeLines('1H'));
  col2Items.push(...getTimeframeLines('15M'));

  // Compile Column 3: Sub-15M extended (if populated), 5M, 1M, Opening Candle Levels, Retail Strategy, Overall Notes
  const col3Items: ColItem[] = [];
  EXTENDED_TIMEFRAME_ORDER.forEach((tf) => {
    if (isCol3Ext(tf) && isTimeframeDataPopulated(report.timeframes?.[tf])) {
      col3Items.push(...getTimeframeLines(tf));
    }
  });
  col3Items.push(...getTimeframeLines('5M'));
  col3Items.push(...getTimeframeLines('1M'));

  if (report.openingCandles && report.openingCandles.length > 0) {
    col3Items.push({ type: 'heading', text: 'OPENING CANDLE LEVELS' });
    const ocSummary = report.openingCandles
      .map((oc) => `${oc.session}: ${oc.level || '—'}`)
      .join('  |  ');
    col3Items.push({ type: 'body', text: ocSummary });
    col3Items.push({ type: 'rule', text: '' });
  }

  if (
    report.retailStrategies &&
    report.retailStrategies.length > 0 &&
    presentationConfig?.sectionVisibility?.notesAndLevels?.retailStrategy !== false
  ) {
    col3Items.push({ type: 'heading', text: `RETAIL STRATEGY (${report.retailStrategies.length})` });
    for (const entry of report.retailStrategies) {
      const head = `• [${entry.type === 'chart_pattern' ? 'Pattern' : 'Indicator'} | ${getTimeframeDisplayLabel(entry.timeframe)}] ${entry.title || 'Observation'}${entry.interpretation ? ` (${entry.interpretation})` : ''}`;
      col3Items.push({ type: 'body', text: head });
      const details: string[] = [];
      if (entry.type === 'chart_pattern') {
        if (entry.necklineOrTrigger) details.push(`Trigger: ${entry.necklineOrTrigger}`);
        if (entry.keyZoneOrBoundary) details.push(`Zone: ${entry.keyZoneOrBoundary}`);
        if (entry.breakoutStatus) details.push(`Status: ${entry.breakoutStatus}`);
        if (entry.volumeOrConfirmation) details.push(`Confirmation: ${entry.volumeOrConfirmation}`);
        if (entry.targetOrInvalidationNotes) details.push(`Target/Inv: ${entry.targetOrInvalidationNotes}`);
      } else {
        if (entry.configuration) details.push(`Config: ${entry.configuration}`);
        if (entry.recordedValue) details.push(`Value: ${entry.recordedValue}`);
        if (entry.signalOrCondition) details.push(`Signal: ${entry.signalOrCondition}`);
        if (entry.observationTimestamp) details.push(`Observed: ${entry.observationTimestamp}`);
      }
      if (entry.strategySnapshot?.name) details.push(`Strategy: ${entry.strategySnapshot.name}`);
      if (details.length > 0) {
        col3Items.push({ type: 'body', text: details.join(' | ') });
      }
      if (entry.notes && entry.notes.trim()) {
        col3Items.push({ type: 'body', text: `Notes: ${entry.notes.trim()}` });
      }
    }
    col3Items.push({ type: 'rule', text: '' });
  }

  col3Items.push({ type: 'heading', text: 'OVERALL NOTES' });
  if (report.overallNotes && report.overallNotes.trim()) {
    col3Items.push({ type: 'body', text: report.overallNotes.trim() });
  } else {
    col3Items.push({ type: 'body', text: 'None recorded' });
  }
  col3Items.push({ type: 'rule', text: '' });

  // Render a column's items cleanly across as many pages as needed without clipping
  const colStartPage = doc.getCurrentPageInfo().pageNumber;
  const colBottomLimit = usableBottom - 4;
  const colPageBottomY: Record<number, number> = {};

  const renderColumnItems = (
    items: ColItem[],
    x: number,
    startPage: number,
    startY: number
  ): { endPage: number; endY: number } => {
    let curPage = startPage;
    let y = startY;
    doc.setPage(curPage);

    const recordPageY = (pageNum: number, valY: number) => {
      colPageBottomY[pageNum] = Math.max(colPageBottomY[pageNum] || 0, valY);
    };

    const advanceColumnPage = () => {
      recordPageY(curPage, y);
      curPage += 1;
      if (curPage > doc.getNumberOfPages()) {
        addNewPage();
      } else {
        doc.setPage(curPage);
      }
      y = marginY + 6;
    };

    const ensureColSpace = (neededH: number) => {
      if (y + neededH > colBottomLimit) {
        advanceColumnPage();
      }
    };

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const nextItem = items[idx + 1];

      if (item.type === 'heading') {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);

        let headingHeight = 4.5;
        let splitModeLines: string[] | null = null;
        if (item.text.includes(' | ')) {
          const [labelPart, statusPart] = item.text.split(' | ');
          const prefix = `${labelPart} | `;
          const labelWidth = doc.getTextWidth(prefix) * 1.1 + 1.2;
          const statusWidth = doc.getTextWidth(statusPart) * 1.1;
          if (labelWidth + statusWidth > colWidth - 6) {
            const lines: string[] = doc.splitTextToSize(labelPart, colWidth - 7);
            splitModeLines = lines;
            headingHeight = lines.length * 3.6 + 4.2;
          }
        } else {
          const lines: string[] = doc.splitTextToSize(item.text, colWidth - 7);
          splitModeLines = lines;
          headingHeight = lines.length * 3.6 + 1.2;
        }

        // Prevent orphan heading at bottom of column/page by keeping it with the start of the next item
        let minFollowerHeight = 0;
        if (nextItem?.type === 'body') {
          minFollowerHeight = 4.2;
        } else if (nextItem?.type === 'personal_bias') {
          minFollowerHeight = 7.4;
        }
        ensureColSpace(headingHeight + minFollowerHeight + 0.5);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        if (item.text.includes(' | ')) {
          const [labelPart, statusPart] = item.text.split(' | ');
          const statusColor = getPdfStatusColor(statusPart, theme.isDark);
          const prefix = `${labelPart} | `;
          const labelWidth = doc.getTextWidth(prefix) * 1.1 + 1.2;
          const statusWidth = doc.getTextWidth(statusPart) * 1.1;
          if (labelWidth + statusWidth <= colWidth - 6) {
            doc.setTextColor(...theme.headingText);
            doc.text(prefix, x, y);
            doc.setTextColor(...statusColor);
            doc.text(statusPart, x + labelWidth, y);
            y += 4.5;
          } else {
            doc.setTextColor(...theme.headingText);
            const lLines = splitModeLines || doc.splitTextToSize(labelPart, colWidth - 7);
            doc.text(lLines, x, y);
            y += lLines.length * 3.6;
            doc.setTextColor(...statusColor);
            doc.text(statusPart, x, y);
            y += 4.2;
          }
        } else {
          doc.setTextColor(...theme.headingText);
          const lines = splitModeLines || doc.splitTextToSize(item.text, colWidth - 7);
          doc.text(lines, x, y);
          y += lines.length * 3.6 + 1.2;
        }
      } else if (item.type === 'body') {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);

        if (item.text.startsWith('Bias:')) {
          const biasVal = item.text.replace('Bias:', '').trim();
          const bLabelWidth = doc.getTextWidth('Bias: ') * 1.15 + 1;
          const biasLines = doc.splitTextToSize(biasVal, Math.max(12, colWidth - 7 - bLabelWidth));
          ensureColSpace(biasLines.length * 3.2 + 1);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(...theme.primaryText);
          doc.text('Bias: ', x, y);
          doc.setTextColor(...getPdfStatusColor(biasVal, theme.isDark));
          doc.setFont('helvetica', 'bold');
          doc.text(biasLines, x + bLabelWidth, y);
          doc.setFont('helvetica', 'normal');
          y += biasLines.length * 3.2 + 0.8;
        } else {
          doc.setTextColor(...theme.primaryText);
          const lines = doc.splitTextToSize(item.text, colWidth - 7);
          for (const line of lines) {
            ensureColSpace(3.4);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(...theme.primaryText);
            doc.text(line, x, y);
            y += 3.1;
          }
          y += 1.2;
        }
      } else if (item.type === 'personal_bias') {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        const labelLines = doc.splitTextToSize(`${item.label}:`, colWidth - 7);
        const bodyLines = doc.splitTextToSize(item.text, colWidth - 7);
        // Keep the personal bias label together with at least its first wrapped body line on page breaks
        const minKeepHeight = labelLines.length * 3.1 + (bodyLines.length > 0 ? 3.4 : 0) + 1.0;
        ensureColSpace(minKeepHeight);

        for (const lblLine of labelLines) {
          ensureColSpace(3.4);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.5);
          doc.setTextColor(...theme.headingText);
          doc.text(lblLine, x, y);
          y += 3.1;
        }
        doc.setTextColor(...theme.primaryText);
        for (const bLine of bodyLines) {
          ensureColSpace(3.4);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.5);
          doc.setTextColor(...theme.primaryText);
          doc.text(bLine, x, y);
          y += 3.2;
        }
        doc.setFont('helvetica', 'normal');
        y += 1.0;
      } else if (item.type === 'rule') {
        if (y + 3 <= colBottomLimit) {
          doc.setDrawColor(...theme.dividerColor);
          doc.setLineWidth(0.2);
          doc.line(x, y, x + colWidth, y);
          y += 2.8;
        }
      }
    }

    recordPageY(curPage, y);
    return { endPage: curPage, endY: y };
  };

  const col1End = renderColumnItems(col1Items, colX[0], colStartPage, bodyStartY);
  const col2End = renderColumnItems(col2Items, colX[1], colStartPage, bodyStartY);
  const col3End = renderColumnItems(col3Items, colX[2], colStartPage, bodyStartY);

  const maxColumnPage = Math.max(col1End.endPage, col2End.endPage, col3End.endPage);

  // Draw subtle vertical column separators on every page spanned by columns
  for (let p = colStartPage; p <= maxColumnPage; p++) {
    doc.setPage(p);
    doc.setDrawColor(...theme.dividerColor);
    doc.setLineWidth(0.2);
    const separatorTop = p === colStartPage ? bodyStartY - 2 : marginY + 4;
    const separatorBottom = p < maxColumnPage
      ? colBottomLimit
      : Math.min(colPageBottomY[p] || colBottomLimit, colBottomLimit);
    if (separatorBottom > separatorTop + 2) {
      doc.line(colX[1] - gutter / 2, separatorTop, colX[1] - gutter / 2, separatorBottom);
      doc.line(colX[2] - gutter / 2, separatorTop, colX[2] - gutter / 2, separatorBottom);
    }
  }

  doc.setPage(maxColumnPage);
  const maxPageColumnY = Math.max(
    col1End.endPage === maxColumnPage ? col1End.endY : marginY + 6,
    col2End.endPage === maxColumnPage ? col2End.endY : marginY + 6,
    col3End.endPage === maxColumnPage ? col3End.endY : marginY + 6
  );

  // Full-width ending: Matching Values, Scenarios, Trades, Attachments, and Footer
  let endingY = maxPageColumnY + 4;
  if (endingY > usableBottom - 20) {
    addNewPage();
    endingY = marginY + 6;
  }

  // Full-width separator
  doc.setDrawColor(...theme.dividerColor);
  doc.setLineWidth(0.3);
  doc.line(marginX, endingY, marginX + usableWidth, endingY);
  endingY += 4;

  // Helper to ensure enough vertical room or start a new page
  const ensureSpace = (neededHeight: number) => {
    if (endingY + neededHeight > usableBottom) {
      addNewPage();
      endingY = marginY + 6;
    }
  };

  // Matching Values section
  ensureSpace(18);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...theme.headingText);
  doc.text('MATCHING VALUES', marginX, endingY);
  endingY += 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...theme.primaryText);

  if (matchingValues.length > 0) {
    for (const group of matchingValues) {
      const occText = group.occurrences
        .map((occ) => `${occ.timeframe} ${occ.field}`)
        .join(', ');
      const matchLine = `• Price ${group.displayPrice}: ${occText}`;
      const lines = doc.splitTextToSize(matchLine, usableWidth);
      ensureSpace(lines.length * 3.2 + 1.5);
      doc.text(lines, marginX, endingY);
      endingY += lines.length * 3.2 + 0.8;
    }
  } else {
    doc.text('None detected', marginX, endingY);
    endingY += 4;
  }

  endingY += 3;

  // PLANNED SCENARIOS SECTION
  ensureSpace(28);
  doc.setDrawColor(...theme.dividerColor);
  doc.setLineWidth(0.3);
  doc.line(marginX, endingY, marginX + usableWidth, endingY);
  endingY += 4;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...theme.headingText);
  const scnCount = report.scenarios?.length || 0;
  doc.text(`PLANNED SCENARIOS (${scnCount})`, marginX, endingY);
  endingY += 4.5;

  if (report.scenarios && report.scenarios.length > 0) {
    for (const sc of report.scenarios) {
      ensureSpace(18);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      const scDir = sc.direction || '';
      const scDirColor = getPdfStatusColor(scDir, theme.isDark);
      
      const drawInlineToken = (token: string, color: [number, number, number], curOffset: number): number => {
        doc.setTextColor(...color);
        const w = doc.getTextWidth(token) * 1.18;
        if (curOffset > marginX && curOffset + w > marginX + usableWidth - 8) {
          endingY += 3.8;
          ensureSpace(6);
          curOffset = marginX;
        }
        if (curOffset + w > marginX + usableWidth - 8) {
          const wrapped = doc.splitTextToSize(token, Math.max(20, (marginX + usableWidth - curOffset) * 0.85));
          for (let wi = 0; wi < wrapped.length; wi++) {
            ensureSpace(4);
            doc.text(wrapped[wi], curOffset, endingY);
            if (wi < wrapped.length - 1) {
              endingY += 3.8;
              curOffset = marginX + 2;
            }
          }
          return curOffset + doc.getTextWidth(wrapped[wrapped.length - 1]) * 1.18 + 3;
        }
        doc.text(token, curOffset, endingY);
        return curOffset + w + 3;
      };

      let offset = marginX;
      offset = drawInlineToken(sc.label || 'Scenario', theme.primaryText, offset);
      if (sc.direction) {
        offset = drawInlineToken(`[${sc.direction.toUpperCase()}]`, scDirColor, offset);
      }
      const scStrategy = sc.strategy || sc.strategySnapshot?.name;
      if (scStrategy) {
        offset = drawInlineToken(`— ${scStrategy}`, theme.headingText, offset);
      }
      if (sc.images && sc.images.length > 0) {
        drawInlineToken(`[${sc.images.length} chart(s)]`, theme.secondaryText, offset);
      }

      endingY += 3.8;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...theme.primaryText);

      if (sc.description) {
        const descLines = doc.splitTextToSize(`Description: ${sc.description}`, usableWidth);
        for (const line of descLines) {
          ensureSpace(3.5);
          doc.text(line, marginX, endingY);
          endingY += 3.2;
        }
        endingY += 0.8;
      }

      if (sc.entryConditions) {
        const entryLines = doc.splitTextToSize(`Entry Rules: ${sc.entryConditions}`, usableWidth);
        for (const line of entryLines) {
          ensureSpace(3.5);
          doc.text(line, marginX, endingY);
          endingY += 3.2;
        }
        endingY += 0.8;
      }

      if (sc.invalidationConditions) {
        doc.setTextColor(...theme.warningText);
        const invLines = doc.splitTextToSize(`Invalidation: ${sc.invalidationConditions}`, usableWidth);
        for (const line of invLines) {
          ensureSpace(3.5);
          doc.text(line, marginX, endingY);
          endingY += 3.2;
        }
        endingY += 1.5;
        doc.setTextColor(...theme.primaryText);
      } else {
        endingY += 1;
      }
    }
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(...theme.secondaryText);
    doc.text('No scenarios recorded.', marginX, endingY);
    endingY += 4.5;
  }

  // TRADES TAKEN SECTION
  ensureSpace(28);
  doc.setDrawColor(...theme.dividerColor);
  doc.setLineWidth(0.3);
  doc.line(marginX, endingY, marginX + usableWidth, endingY);
  endingY += 4;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...theme.headingText);
  const tradeCount = report.trades?.length || 0;
  doc.text(`TRADES TAKEN (${tradeCount})`, marginX, endingY);
  endingY += 4.5;

  if (report.trades && report.trades.length > 0) {
    for (const trd of report.trades) {
      ensureSpace(16);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);

      const trdDir = trd.direction || 'Trade';
      const dirColor = getPdfStatusColor(trdDir, theme.isDark);
      const outcomeColor = getPdfStatusColor(trd.outcome, theme.isDark);
      const rulesColor = trd.rulesFollowed !== false
        ? getPdfStatusColor('Bullish', theme.isDark)
        : getPdfStatusColor('Bearish', theme.isDark);

      const drawTradeToken = (token: string, color: [number, number, number], curOffset: number): number => {
        doc.setTextColor(...color);
        const w = doc.getTextWidth(token) * 1.18;
        if (curOffset > marginX && curOffset + w > marginX + usableWidth - 8) {
          endingY += 3.8;
          ensureSpace(6);
          curOffset = marginX + 2;
        }
        if (curOffset + w > marginX + usableWidth - 8) {
          const availW = Math.max(20, (marginX + usableWidth - curOffset) * 0.85);
          const wrapped = doc.splitTextToSize(token, availW);
          for (let wi = 0; wi < wrapped.length; wi++) {
            ensureSpace(4);
            doc.text(wrapped[wi], curOffset, endingY);
            if (wi < wrapped.length - 1) {
              endingY += 3.8;
              curOffset = marginX + 2;
            }
          }
          return curOffset + doc.getTextWidth(wrapped[wrapped.length - 1]) * 1.18 + 3;
        }
        doc.text(token, curOffset, endingY);
        return curOffset + w + 3;
      };

      let trdOffset = marginX;
      trdOffset = drawTradeToken(`• ${trdDir.toUpperCase()}`, dirColor, trdOffset);
      trdOffset = drawTradeToken(`— ${trd.scenarioLabel || 'Execution'}`, theme.primaryText, trdOffset);
      const validityLabel = formatSetupValidityBadge(trd.setupValidity);
      const validityColor = trd.setupValidity === 'Valid'
        ? getPdfStatusColor('Bullish', theme.isDark)
        : trd.setupValidity === 'Invalid'
        ? getPdfStatusColor('Bearish', theme.isDark)
        : theme.secondaryText;
      trdOffset = drawTradeToken(`[${validityLabel}]`, validityColor, trdOffset);
      if (trd.outcome) {
        trdOffset = drawTradeToken(`[${trd.outcome}]`, outcomeColor, trdOffset);
      }
      const rulesBadge = trd.rulesFollowed !== false ? '[Rules Followed]' : '[Rules Broken]';
      trdOffset = drawTradeToken(rulesBadge, rulesColor, trdOffset);
      if (trd.images && trd.images.length > 0) {
        drawTradeToken(`[${trd.images.length} screenshot(s)]`, theme.secondaryText, trdOffset);
      }

      endingY += 3.8;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...theme.primaryText);

      const priceParts: string[] = [];
      const trdStrategy = trd.strategy || trd.strategySnapshot?.name || trd.scenarioSnapshot?.strategy;
      if (trdStrategy) priceParts.push(`Strategy: ${trdStrategy}`);
      if (trd.timeframeTaken) priceParts.push(`TF: ${trd.timeframeTaken}`);
      if (trd.session) priceParts.push(`Session: ${trd.session}`);
      if (trd.entryPrice) priceParts.push(`Entry: ${trd.entryPrice}`);
      if (trd.stopLoss) priceParts.push(`SL: ${trd.stopLoss}`);
      if (trd.takeProfit) priceParts.push(`TP: ${trd.takeProfit}`);
      if (trd.exitPrice) priceParts.push(`Exit: ${trd.exitPrice}`);
      if (trd.plannedRRChoice) {
        const plannedText = trd.plannedRRChoice === 'Custom' ? trd.plannedRRRatio || 'Custom' : trd.plannedRRChoice;
        priceParts.push(`Planned R:R: ${plannedText}`);
      }
      if (trd.riskReward) priceParts.push(`R:R: ${trd.riskReward}`);
      if (trd.closedDate) {
        priceParts.push(`Closed: ${trd.closedDate}${trd.closedTime ? ` ${trd.closedTime}` : ''}`);
      }

      if (priceParts.length > 0) {
        const priceLines = doc.splitTextToSize(priceParts.join('  •  '), (usableWidth - 3) * 0.9);
        for (const pLine of priceLines) {
          ensureSpace(3.5);
          doc.text(pLine, marginX + 3, endingY);
          endingY += 3.2;
        }
        endingY += 0.5;
      }

      if (trd.notes) {
        const noteLines = doc.splitTextToSize(`Notes: "${trd.notes}"`, usableWidth - 3);
        doc.setFont('helvetica', 'italic');
        doc.setTextColor(...theme.secondaryText);
        for (const line of noteLines) {
          ensureSpace(3.5);
          doc.text(line, marginX + 3, endingY);
          endingY += 3.2;
        }
        endingY += 1;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...theme.primaryText);
      } else {
        endingY += 1.5;
      }
    }
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(...theme.secondaryText);
    doc.text('No trades recorded.', marginX, endingY);
    endingY += 4.5;
  }

  // =========================================================================
  // ATTACHED CHARTS & SCREENSHOTS SECTION (Compact Thumbnail Grid)
  // Preserves aspect ratio, maximum dimensions, honest error handling, zooming
  // =========================================================================
  const includeTfCharts = presentationConfig?.pdfImages?.includeTimeframeCharts !== false;
  const includeScenarioImages = presentationConfig?.pdfImages?.includeScenarioImages !== false;
  const includeTradeImages = presentationConfig?.pdfImages?.includeTradeImages !== false;

  interface AttachedChartItem {
    id: string;
    label: string;
    sublabel: string;
    caption?: string;
    imgUrl?: string;
  }

  const allAttachedCharts: AttachedChartItem[] = [];

  if (includeTfCharts) {
    for (const tf of ALL_TIMEFRAME_ORDER) {
      const imgId = report.timeframes?.[tf]?.chartImageId;
      if (imgId) {
        allAttachedCharts.push({
          id: imgId,
          label: `${TIMEFRAME_DISPLAY_NAMES[tf] || getTimeframeDisplayLabel(tf)} TIMEFRAME`,
          sublabel: `Analysis Chart (${report.pair})`,
          imgUrl: allImages[imgId] || allImages[tf],
        });
      }
    }
  }

  if (report.retailStrategies && report.retailStrategies.length > 0) {
    for (const entry of report.retailStrategies) {
      if (entry.chartImageId) {
        allAttachedCharts.push({
          id: entry.chartImageId,
          label: `RETAIL STRATEGY: ${entry.title || (entry.type === 'chart_pattern' ? 'Chart Pattern' : 'Indicator')}`,
          sublabel: `${getTimeframeDisplayLabel(entry.timeframe)} • ${entry.interpretation || 'Observation'}`,
          imgUrl: allImages[entry.chartImageId],
        });
      }
    }
  }

  if (includeScenarioImages && report.scenarios) {
    for (const sc of report.scenarios) {
      const scImages = sc.images;
      if (scImages && scImages.length > 0) {
        scImages.forEach((img, idx) => {
          allAttachedCharts.push({
            id: img.id,
            label: `SCENARIO: ${sc.label || 'Plan'} (Chart ${idx + 1}/${scImages.length})`,
            sublabel: `${sc.direction || 'Setup'} • ${sc.strategy || 'Strategy'}`,
            caption: img.caption,
            imgUrl: img.dataUrl || allImages[img.id],
          });
        });
      }
    }
  }

  if (includeTradeImages && report.trades) {
    for (const trd of report.trades) {
      const trdImages = trd.images;
      if (trdImages && trdImages.length > 0) {
        trdImages.forEach((img, idx) => {
          allAttachedCharts.push({
            id: img.id,
            label: `TRADE: ${trd.direction || 'Trade'} (Screenshot ${idx + 1}/${trdImages.length})`,
            sublabel: `${trd.scenarioLabel || 'Execution'} • Outcome: ${trd.outcome || 'N/A'}`,
            caption: img.caption,
            imgUrl: img.dataUrl || allImages[img.id],
          });
        });
      }
    }
  }

  if (allAttachedCharts.length > 0) {
    // Render compact 2-column thumbnail cards
    const thumbGutter = 5;
    const thumbCardWidth = (usableWidth - thumbGutter) / 2; // ~91.5 mm
    const maxImgW = thumbCardWidth - 6; // ~85.5 mm
    const maxImgH = 50; // max 50mm height to avoid tall screenshots consuming a full page
    const cardPaddingTop = 8;
    const cardPaddingBottom = 6;

    // Pre-measure first row so section heading never orphans at bottom of previous page
    const firstItem = allAttachedCharts[0];
    const secondItem = allAttachedCharts[1] as AttachedChartItem | undefined;
    const firstDims1 = firstItem.imgUrl
      ? await getPdfImageDimensions(firstItem.imgUrl, maxImgW, maxImgH)
      : { width: maxImgW, height: 45, error: true };
    const firstDims2 = secondItem?.imgUrl
      ? await getPdfImageDimensions(secondItem.imgUrl, maxImgW, maxImgH)
      : { width: maxImgW, height: 45, error: Boolean(secondItem) };
    const firstRowH =
      Math.max(firstDims1.height, secondItem ? firstDims2.height : 0) +
      cardPaddingTop +
      cardPaddingBottom +
      (firstItem.caption || secondItem?.caption ? 5 : 0);

    ensureSpace(14 + firstRowH);
    doc.setDrawColor(...theme.dividerColor);
    doc.setLineWidth(0.3);
    doc.line(marginX, endingY, marginX + usableWidth, endingY);
    endingY += 4;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...theme.headingText);
    doc.text(`ATTACHED CHARTS & SCREENSHOTS (${allAttachedCharts.length})`, marginX, endingY);
    endingY += 5;

    for (let i = 0; i < allAttachedCharts.length; i += 2) {
      const item1 = allAttachedCharts[i];
      const item2 = allAttachedCharts[i + 1] as AttachedChartItem | undefined;

      // Measure dimensions for item1
      let dims1 = { width: maxImgW, height: 45, error: false };
      if (i === 0) {
        dims1 = firstDims1;
      } else if (item1.imgUrl) {
        dims1 = await getPdfImageDimensions(item1.imgUrl, maxImgW, maxImgH);
      } else {
        dims1.error = true;
      }

      // Measure dimensions for item2 if present
      let dims2 = { width: maxImgW, height: 45, error: false };
      if (i === 0 && secondItem) {
        dims2 = firstDims2;
      } else if (item2?.imgUrl) {
        dims2 = await getPdfImageDimensions(item2.imgUrl, maxImgW, maxImgH);
      } else if (item2) {
        dims2.error = true;
      }

      const rowH = Math.max(dims1.height, item2 ? dims2.height : 0) + cardPaddingTop + cardPaddingBottom + (item1.caption || item2?.caption ? 5 : 0);

      // Check page break
      ensureSpace(rowH + 4);

      // Render Item 1 Card
      const card1X = marginX;
      const card1Y = endingY;

      // Card background and border
      doc.setFillColor(...theme.sectionFill);
      doc.setDrawColor(...theme.cardBorder);
      doc.setLineWidth(0.2);
      doc.roundedRect(card1X, card1Y, thumbCardWidth, rowH, 1.5, 1.5, 'FD');

      // Card Header
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...theme.headingText);
      doc.text(doc.splitTextToSize(item1.label, maxImgW - 8)[0] || item1.label, card1X + 3, card1Y + 4);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...theme.secondaryText);
      doc.text(doc.splitTextToSize(item1.sublabel, maxImgW - 8)[0] || item1.sublabel, card1X + 3, card1Y + 7);

      // Image or Honest Error Message
      if (item1.imgUrl && !dims1.error) {
        try {
          const imgX = card1X + 3 + (maxImgW - dims1.width) / 2;
          const imgY = card1Y + cardPaddingTop;
          doc.addImage(
            item1.imgUrl,
            detectPdfImageFormat(item1.imgUrl),
            imgX,
            imgY,
            dims1.width,
            dims1.height,
            undefined,
            'FAST'
          );
        } catch (err) {
          doc.setFontSize(7);
          doc.setTextColor(...theme.warningText);
          doc.text('[Chart image could not be embedded in PDF]', card1X + 4, card1Y + 22);
        }
      } else {
        doc.setFontSize(7);
        doc.setTextColor(...theme.warningText);
        doc.text('[!] Chart image could not be loaded from storage.', card1X + 4, card1Y + 20);
        doc.setFontSize(6);
        doc.setTextColor(...theme.secondaryText);
        doc.text('(Tap Retry in export dialog to reload)', card1X + 4, card1Y + 24);
      }

      if (item1.caption) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(6.5);
        doc.setTextColor(...theme.secondaryText);
        const capLines = doc.splitTextToSize(`"${item1.caption}"`, maxImgW);
        doc.text(capLines, card1X + 3, card1Y + cardPaddingTop + dims1.height + 3.5);
      }

      // Render Item 2 Card (if present)
      if (item2) {
        const card2X = marginX + thumbCardWidth + thumbGutter;
        const card2Y = endingY;

        doc.setFillColor(...theme.sectionFill);
        doc.setDrawColor(...theme.cardBorder);
        doc.setLineWidth(0.2);
        doc.roundedRect(card2X, card2Y, thumbCardWidth, rowH, 1.5, 1.5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(...theme.headingText);
        doc.text(doc.splitTextToSize(item2.label, maxImgW - 8)[0] || item2.label, card2X + 3, card2Y + 4);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(...theme.secondaryText);
        doc.text(doc.splitTextToSize(item2.sublabel, maxImgW - 8)[0] || item2.sublabel, card2X + 3, card2Y + 7);

        if (item2.imgUrl && !dims2.error) {
          try {
            const imgX = card2X + 3 + (maxImgW - dims2.width) / 2;
            const imgY = card2Y + cardPaddingTop;
            doc.addImage(
              item2.imgUrl,
              detectPdfImageFormat(item2.imgUrl),
              imgX,
              imgY,
              dims2.width,
              dims2.height,
              undefined,
              'FAST'
            );
          } catch (err) {
            doc.setFontSize(7);
            doc.setTextColor(...theme.warningText);
            doc.text('[Chart image could not be embedded in PDF]', card2X + 4, card2Y + 22);
          }
        } else {
          doc.setFontSize(7);
          doc.setTextColor(...theme.warningText);
          doc.text('[!] Chart image could not be loaded from storage.', card2X + 4, card2Y + 20);
          doc.setFontSize(6);
          doc.setTextColor(...theme.secondaryText);
          doc.text('(Tap Retry in export dialog to reload)', card2X + 4, card2Y + 24);
        }

        if (item2.caption) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(6.5);
          doc.setTextColor(...theme.secondaryText);
          const capLines = doc.splitTextToSize(`"${item2.caption}"`, maxImgW);
          doc.text(capLines, card2X + 3, card2Y + cardPaddingTop + dims2.height + 3.5);
        }
      }

      endingY += rowH + 4;
    }
  }

  // =========================================================================
  // FINAL PASS: Page Numbering & Footer across all generated pages
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const footerY = pageHeight - marginY + 2;

    doc.setDrawColor(...theme.dividerColor);
    doc.setLineWidth(0.2);
    doc.line(marginX, footerY - 3, marginX + usableWidth, footerY - 3);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...theme.secondaryText);
    doc.text(
      `ABMAX ANALYSIS  •  ${report.pair}  •  ${theme.displayName}`,
      marginX,
      footerY
    );

    const pageStr = `Page ${i} of ${totalPages}`;
    const pageStrWidth = doc.getTextWidth(pageStr);
    doc.text(pageStr, marginX + usableWidth - pageStrWidth, footerY);
  }

  // Sanitize filename: ABMAX_[PAIR]_[STYLE]_[DATE].pdf
  const sanitizedPair = (report.pair || 'UNKNOWN').replace(/[^a-zA-Z0-9_-]/g, '_');
  const sanitizedDate = (report.date || new Date().toISOString().slice(0, 10)).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  const stylePart = theme.style && theme.style !== 'minimal' ? `_${theme.style}` : '';
  const filename = `ABMAX_${sanitizedPair}${stylePart}_${sanitizedDate}.pdf`;
  const pdfBlob = doc.output('blob');

  return { blob: pdfBlob, filename, doc, style: theme.style };
}

/**
 * Generates and triggers download of an A4 portrait PDF with selectable text
 * matching the chosen presentation style. Defaults to 'minimal' (Minimal Journal).
 */
export async function downloadReportPdf(options: ExportPdfOptions): Promise<void> {
  const { blob, filename } = await generateReportPdfBlob(options);
  await exportBlobOrDownload(blob, filename, 'application/pdf', 'ABMAX Analysis PDF');
}

/**
 * Generates an A4 portrait PDF for a finalized Daily or Weekly Review Snapshot
 * plus its append-only chronological amendments across all 3 ABMAX PDF themes.
 */
export async function generateFinalReviewPdfBlob(
  snapshot: FinalReviewSnapshot,
  amendments: ReviewAmendment[] = [],
  style: PdfExportStyle = 'minimal'
): Promise<{ blob: Blob; filename: string; style: PdfExportStyle }> {
  const theme = PDF_THEMES[style] || PDF_THEMES.minimal;
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  installPdfTextSanitizer(doc);

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 12;
  const marginY = 12;
  const usableWidth = pageWidth - marginX * 2;
  const usableBottom = pageHeight - marginY - 14;

  const applyPageBackground = () => {
    if (theme.isDark) {
      doc.setFillColor(...theme.pageBg);
      doc.rect(0, 0, pageWidth, pageHeight, 'F');
    }
  };

  applyPageBackground();
  let curY = marginY + 4;

  const ensureSpace = (neededMm: number) => {
    if (curY + neededMm > usableBottom) {
      doc.addPage();
      applyPageBackground();
      curY = marginY + 4;
    }
  };

  const drawDivider = () => {
    ensureSpace(5);
    doc.setDrawColor(...theme.dividerColor);
    doc.setLineWidth(0.3);
    doc.line(marginX, curY, marginX + usableWidth, curY);
    curY += 4.5;
  };

  const writeSectionHeading = (title: string) => {
    ensureSpace(12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...theme.headingText);
    doc.text(title.toUpperCase(), marginX, curY);
    curY += 5;
  };

  const writeWrappedText = (
    text: string,
    x: number,
    width: number,
    options?: {
      fontSize?: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      color?: [number, number, number];
      lineHeight?: number;
    }
  ) => {
    const clean = (text || '').trim();
    if (!clean) return;
    const fontSize = options?.fontSize ?? 8.2;
    const lineHeight = options?.lineHeight ?? 3.8;
    doc.setFont('helvetica', options?.fontStyle ?? 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(...(options?.color ?? theme.primaryText));
    const lines = doc.splitTextToSize(clean, Math.max(20, width * 0.9));
    for (const line of lines) {
      ensureSpace(lineHeight + 1);
      doc.text(line, x, curY);
      curY += lineHeight;
    }
  };

  const writeLabeledBlock = (label: string, body?: string | null) => {
    const clean = (body || '').trim();
    if (!clean) return;
    ensureSpace(11);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...theme.secondaryText);
    doc.text(label, marginX, curY);
    curY += 3.8;

    writeWrappedText(clean, marginX + 2, usableWidth - 2, {
      fontSize: 8.5,
      fontStyle: 'normal',
      color: theme.primaryText,
      lineHeight: 3.9,
    });
    curY += 2.2;
  };

  // Document Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...theme.headingText);
  const headerTitle = `ABMAX FINAL ${snapshot.periodType.toUpperCase()} REVIEW  •  ${snapshot.periodKey}`;
  const headerTitleLines = doc.splitTextToSize(headerTitle, usableWidth * 0.9);
  for (const hLine of headerTitleLines) {
    ensureSpace(6);
    doc.text(hLine, marginX, curY);
    curY += 5.2;
  }

  const periodRangePart =
    snapshot.periodStartDate && snapshot.periodEndDate
      ? ` (${snapshot.periodStartDate} to ${snapshot.periodEndDate})`
      : '';
  writeWrappedText(
    `Period: ${snapshot.periodLabel}${periodRangePart}   •   Timezone: ${snapshot.timezone}   •   Finalized: ${new Date(
      snapshot.finalizedAt
    ).toLocaleString()}`,
    marginX,
    usableWidth,
    { fontSize: 8.2, color: theme.primaryText, lineHeight: 3.8 }
  );

  writeWrappedText(
    `Immutable Snapshot ID: ${snapshot.id}   •   Theme: ${theme.displayName}   •   Private Notes Included: ${
      snapshot.includesPrivateNotes ? 'Yes' : 'No'
    }`,
    marginX,
    usableWidth,
    { fontSize: 7.4, color: theme.secondaryText, lineHeight: 3.5 }
  );
  curY += 1.5;

  doc.setDrawColor(...theme.headerRuleColor);
  doc.setLineWidth(0.5);
  doc.line(marginX, curY, marginX + usableWidth, curY);
  curY += 5.5;

  // Assessment Headline Card
  const headlineLines = doc.splitTextToSize(
    snapshot.assessmentHeadline || snapshot.assessmentPreset,
    usableWidth - 8
  );
  const headlineBoxH = 9 + headlineLines.length * 4.5;
  ensureSpace(headlineBoxH + 4);
  doc.setFillColor(...theme.sectionFill);
  doc.setDrawColor(...theme.cardBorder);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, curY, usableWidth, headlineBoxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...theme.secondaryText);
  doc.text(`OVERALL ASSESSMENT (${snapshot.assessmentPreset.toUpperCase()})`, marginX + 4, curY + 4.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...theme.accentText);
  doc.text(headlineLines, marginX + 4, curY + 9.6);
  curY += headlineBoxH + 5.5;

  // Frozen Metrics Summary (exact pre-split height so lines never overflow card)
  const m = snapshot.frozenMetrics;
  writeSectionHeading('Frozen Performance & Execution Summary');

  const pnlEntries = Object.values(m.realizedPnlByCurrency || {});
  const pnlLines: string[] =
    pnlEntries.length > 0
      ? pnlEntries.map((entry) => {
          const sign = entry.total > 0 ? '+' : '';
          const note = entry.includesManualDaily ? ' (includes manual daily entry)' : '';
          return `Realized ${entry.currency}: ${sign}${entry.total.toFixed(2)} across ${entry.tradeCount} trade(s)${note}`;
        })
      : ['Realized P&L: Not recorded'];

  const rawMetricRows = [
    `Analysis Reports: ${m.analysisReportsCount}   •   Scenarios Created: ${m.scenariosCreatedCount}   •   Executed Scenarios: ${m.executedScenariosCount}`,
    `Trades Taken: ${m.tradesTakenCount}   •   Outcomes: ${m.outcomes.win} Win / ${m.outcomes.loss} Loss / ${m.outcomes.breakeven} Break-even / ${m.outcomes.open} Open`,
    ...pnlLines,
  ];
  if (snapshot.daySummaries && snapshot.daySummaries.length > 0) {
    const completedDays = snapshot.daySummaries.filter((d) => d.status === 'Completed').length;
    const draftDays = snapshot.daySummaries.filter((d) => d.status === 'Draft').length;
    const missingDays = snapshot.daySummaries.filter((d) => d.status === 'Missing').length;
    rawMetricRows.push(
      `Daily Review Coverage: ${completedDays} Completed / ${draftDays} Draft / ${missingDays} Missing (of ${snapshot.daySummaries.length} days)`
    );
  }
  if (snapshot.unassessedReportIds && snapshot.unassessedReportIds.length > 0) {
    rawMetricRows.push(
      `Unassessed Analyses Acknowledged: ${snapshot.unassessedReportIds.length} report(s) left unassessed at finalization`
    );
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const splitMetricRows = rawMetricRows.map((row) =>
    doc.splitTextToSize(row, usableWidth - 6) as string[]
  );
  const totalMetricLineCount = splitMetricRows.reduce((acc, lines) => acc + lines.length, 0);
  const metricBoxH = 6 + totalMetricLineCount * 4.1 + (splitMetricRows.length - 1) * 0.8;
  ensureSpace(metricBoxH + 4);
  doc.setFillColor(...theme.sectionFill);
  doc.setDrawColor(...theme.cardBorder);
  doc.roundedRect(marginX, curY, usableWidth, metricBoxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...theme.primaryText);
  let metricY = curY + 4.8;
  for (const lines of splitMetricRows) {
    for (const line of lines) {
      doc.text(line, marginX + 3, metricY);
      metricY += 4.1;
    }
    metricY += 0.8;
  }
  curY += metricBoxH + 5.5;

  // Qualitative Reflections
  writeSectionHeading('Review Notes & Reflections');
  writeLabeledBlock('Analysis Quality', snapshot.analysisQuality);
  writeLabeledBlock('Execution Quality', snapshot.executionQuality);
  writeLabeledBlock('Reason for No Trade', snapshot.reasonForNoTrade);
  writeLabeledBlock('No-Trade Reflection', snapshot.noTradeReflection);
  writeLabeledBlock('Key Lessons', snapshot.lessons);
  writeLabeledBlock('What to Repeat', snapshot.whatToRepeat);
  writeLabeledBlock('What to Change', snapshot.whatToChange);
  writeLabeledBlock('Overall Note', snapshot.overallNote);

  if (
    !snapshot.analysisQuality?.trim() &&
    !snapshot.executionQuality?.trim() &&
    !snapshot.reasonForNoTrade?.trim() &&
    !snapshot.noTradeReflection?.trim() &&
    !snapshot.lessons?.trim() &&
    !snapshot.whatToRepeat?.trim() &&
    !snapshot.whatToChange?.trim() &&
    !snapshot.overallNote?.trim()
  ) {
    ensureSpace(6);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(...theme.secondaryText);
    doc.text('No additional written reflection notes recorded.', marginX, curY);
    curY += 5;
  }

  // Monthly -> Weekly Summaries Hierarchy
  if (snapshot.periodType === 'monthly' && snapshot.weekSummaries && snapshot.weekSummaries.length > 0) {
    drawDivider();
    writeSectionHeading(`Weekly Summaries (${snapshot.weekSummaries.length})`);
    for (const wk of snapshot.weekSummaries) {
      ensureSpace(16);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.3);
      doc.setTextColor(...theme.headingText);
      doc.text(
        `${wk.weekKey} (${wk.startDate} to ${wk.endDate})  •  Status: ${wk.status}`,
        marginX + 1,
        curY
      );
      curY += 3.9;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(...theme.secondaryText);
      doc.text(
        `Reports: ${wk.reportsCount}  •  Trades: ${wk.tradesCount}  •  Daily Reviews Completed: ${wk.completedDailyCount}/${wk.totalDays}`,
        marginX + 2,
        curY
      );
      curY += 3.9;

      if (wk.analysisQuality?.trim()) {
        writeWrappedText(`Analysis: ${wk.analysisQuality.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.7,
          color: theme.primaryText,
          lineHeight: 3.6,
        });
      }
      if (wk.executionQuality?.trim()) {
        writeWrappedText(`Execution: ${wk.executionQuality.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.7,
          color: theme.primaryText,
          lineHeight: 3.6,
        });
      }
      if (wk.lessons?.trim()) {
        writeWrappedText(`Lessons: ${wk.lessons.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.7,
          color: theme.primaryText,
          lineHeight: 3.6,
        });
      }
      if (wk.status === 'Missing' && !wk.analysisQuality?.trim() && !wk.lessons?.trim()) {
        writeWrappedText('Status: Missing — no finalized weekly review recorded for this week.', marginX + 2, usableWidth - 4, {
          fontSize: 7.5,
          fontStyle: 'italic',
          color: theme.secondaryText,
          lineHeight: 3.5,
        });
      }
      curY += 2;
    }
  }

  // Weekly / Monthly -> Daily Summaries Breakdown
  if (snapshot.daySummaries && snapshot.daySummaries.length > 0) {
    drawDivider();
    writeSectionHeading(`Daily Review Breakdown (${snapshot.daySummaries.length} Days)`);
    for (const day of snapshot.daySummaries) {
      ensureSpace(13);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(...theme.primaryText);
      doc.text(
        `${day.dateKey}  •  Review Status: ${day.status}  •  Reports: ${day.reportsCount}  •  Trades: ${day.tradesCount}`,
        marginX + 1,
        curY
      );
      curY += 3.8;

      if (day.assessmentHeadline?.trim()) {
        writeWrappedText(`Headline: ${day.assessmentHeadline.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.7,
          color: theme.accentText,
          lineHeight: 3.6,
        });
      }
      if (day.analysisQuality?.trim()) {
        writeWrappedText(`Analysis: ${day.analysisQuality.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.6,
          color: theme.primaryText,
          lineHeight: 3.5,
        });
      }
      if (day.executionQuality?.trim()) {
        writeWrappedText(`Execution: ${day.executionQuality.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.6,
          color: theme.primaryText,
          lineHeight: 3.5,
        });
      }
      if (day.lessons?.trim()) {
        writeWrappedText(`Lessons: ${day.lessons.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.6,
          color: theme.primaryText,
          lineHeight: 3.5,
        });
      }
      if (day.overallNote?.trim()) {
        writeWrappedText(`Note: ${day.overallNote.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.6,
          color: theme.secondaryText,
          lineHeight: 3.5,
        });
      }
      if (day.status === 'Missing' && !day.assessmentHeadline?.trim() && !day.overallNote?.trim()) {
        writeWrappedText('No completed or draft daily review recorded for this day.', marginX + 2, usableWidth - 4, {
          fontSize: 7.4,
          fontStyle: 'italic',
          color: theme.secondaryText,
          lineHeight: 3.4,
        });
      }
      curY += 1.8;
    }
  }

  // Individual Report Assessments (Stage A)
  if (snapshot.individualAssessments && snapshot.individualAssessments.length > 0) {
    drawDivider();
    writeSectionHeading(
      `Individual Report Assessments (${snapshot.individualAssessments.length})`
    );
    for (const ia of snapshot.individualAssessments) {
      ensureSpace(16);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(...theme.headingText);
      writeWrappedText(
        `${ia.pair}  •  ${ia.reportTitle} (${ia.date})  •  Scenarios: ${ia.scenariosCount}  •  Trades: ${ia.tradesCount}`,
        marginX + 1,
        usableWidth - 2,
        { fontSize: 8.2, fontStyle: 'bold', color: theme.headingText, lineHeight: 3.8 }
      );

      writeWrappedText(
        `Process: ${ia.processAssessment}   |   Execution: ${ia.executionAssessment}`,
        marginX + 2,
        usableWidth - 4,
        { fontSize: 7.7, fontStyle: 'bold', color: theme.accentText, lineHeight: 3.6 }
      );
      if (ia.whatDoneWell?.trim()) {
        writeWrappedText(`Done Well: ${ia.whatDoneWell.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.7,
          color: theme.primaryText,
          lineHeight: 3.6,
        });
      }
      if (ia.whatNeedsImprovement?.trim()) {
        writeWrappedText(
          `Needs Improvement: ${ia.whatNeedsImprovement.trim()}`,
          marginX + 2,
          usableWidth - 4,
          { fontSize: 7.7, color: theme.primaryText, lineHeight: 3.6 }
        );
      }
      if (ia.lessonOrNote?.trim()) {
        writeWrappedText(`Lesson / Note: ${ia.lessonOrNote.trim()}`, marginX + 2, usableWidth - 4, {
          fontSize: 7.7,
          color: theme.secondaryText,
          lineHeight: 3.6,
        });
      }
      curY += 2.2;
    }
  }

  // Reviewed Items Snapshot
  drawDivider();
  writeSectionHeading(
    `Reviewed Analysis Reports (${snapshot.reviewedItemsSnapshot?.length || 0})`
  );
  if (!snapshot.reviewedItemsSnapshot || snapshot.reviewedItemsSnapshot.length === 0) {
    ensureSpace(6);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(...theme.secondaryText);
    doc.text('No saved analysis reports fell within this period.', marginX, curY);
    curY += 5;
  } else {
    for (const item of snapshot.reviewedItemsSnapshot) {
      ensureSpace(10);
      writeWrappedText(`${item.pair}  •  ${item.title}  (${item.date})`, marginX + 1, usableWidth - 2, {
        fontSize: 8,
        fontStyle: 'bold',
        color: theme.primaryText,
        lineHeight: 3.7,
      });

      writeWrappedText(
        `Scenarios: ${item.scenariosCount} (${item.validCount} Valid / ${item.invalidCount} Invalid)   •   Trades Taken: ${item.tradesCount}`,
        marginX + 2,
        usableWidth - 4,
        { fontSize: 7.5, color: theme.secondaryText, lineHeight: 3.6 }
      );
      curY += 1.5;
    }
  }

  // Append-Only Amendments (Chronological)
  const orderedAmendments = [...amendments].sort((a, b) => a.createdAt - b.createdAt);
  if (orderedAmendments.length > 0) {
    drawDivider();
    writeSectionHeading(`Append-Only Review Amendments (${orderedAmendments.length})`);
    for (let idx = 0; idx < orderedAmendments.length; idx++) {
      const am = orderedAmendments[idx];
      ensureSpace(14);
      writeWrappedText(
        `Amendment #${idx + 1}  •  ${new Date(am.createdAt).toLocaleString()}  •  Reason: ${am.reason}`,
        marginX + 1,
        usableWidth - 2,
        { fontSize: 8, fontStyle: 'bold', color: theme.headingText, lineHeight: 3.8 }
      );

      if (am.correctedNotes?.trim()) {
        writeWrappedText(am.correctedNotes.trim(), marginX + 2, usableWidth - 4, {
          fontSize: 8,
          color: theme.primaryText,
          lineHeight: 3.7,
        });
      }
      if (am.correctedQualityNotes?.trim()) {
        writeWrappedText(
          `Quality note: ${am.correctedQualityNotes.trim()}`,
          marginX + 2,
          usableWidth - 4,
          { fontSize: 7.5, fontStyle: 'italic', color: theme.secondaryText, lineHeight: 3.6 }
        );
      }
      curY += 2.5;
    }
  }

  // Footers across all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const footerY = pageHeight - marginY + 2;
    doc.setDrawColor(...theme.dividerColor);
    doc.setLineWidth(0.2);
    doc.line(marginX, footerY - 3, marginX + usableWidth, footerY - 3);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...theme.secondaryText);
    doc.text(
      `ABMAX ANALYSIS  •  FINAL ${snapshot.periodType.toUpperCase()} REVIEW (${snapshot.periodKey})  •  ${theme.displayName}`,
      marginX,
      footerY
    );
    const pageStr = `Page ${i} of ${totalPages}`;
    doc.text(pageStr, marginX + usableWidth - doc.getTextWidth(pageStr), footerY);
  }

  const safeKey = (snapshot.periodKey || 'review').replace(/[^a-zA-Z0-9_-]/g, '_');
  const styleSuffix = style !== 'minimal' ? `_${style}` : '';
  const filename = `ABMAX_${snapshot.periodType.toUpperCase()}_REVIEW_${safeKey}${styleSuffix}.pdf`;
  return { blob: doc.output('blob'), filename, style };
}

export async function exportFinalReviewPdf(
  snapshot: FinalReviewSnapshot,
  amendments: ReviewAmendment[] = [],
  options: { theme?: PdfExportStyle } = {}
): Promise<{ success: boolean; filename?: string; error?: string }> {
  try {
    const { blob, filename } = await generateFinalReviewPdfBlob(
      snapshot,
      amendments,
      options.theme || 'minimal'
    );
    await exportBlobOrDownload(blob, filename, 'application/pdf', 'ABMAX Final Review PDF');
    return { success: true, filename };
  } catch (err) {
    console.error('[exportFinalReviewPdf] Failed:', err);
    return {
      success: false,
      error: (err as Error).message || 'Could not export Final Review PDF.',
    };
  }
}
