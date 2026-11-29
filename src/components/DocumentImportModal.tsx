import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Upload,
  FileText,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Loader2,
  ArrowRight,
  ArrowLeft,
  Cpu,
  EyeOff,
  Image as ImageIcon,
} from 'lucide-react';
import {
  ALL_TIMEFRAME_ORDER,
  AnalysisData,
  ImportProfileType as ImportProfile,
  InstrumentsConfig,
  TimeframeId,
  WorkspaceVisibilityConfig,
  getTimeframeDisplayLabel,
} from '../types/journal';
import {
  DocumentImportProposal,
  ExternalMultimodalStatus,
  ImportConflictMode,
  ImportImageTarget,
  ImportSelectionConfig,
  ImportUndoRecord,
  ProposedMetadataFields,
  ScenarioConflictAction,
  applyImportProposalToDraft,
  buildDefaultImportSelection,
  buildImportBatchProvenance,
  checkExternalMultimodalAvailability,
  computeSha256Hex,
  countHiddenImportedTargets,
  extractDocumentContent,
  parseExtractedTextToProposal,
  validateImportFile,
} from '../services/documentImport';
import { findImportBatchByFingerprint, saveImage, saveImportBatch } from '../services/db';
import { registerBackHandler } from '../utils/backNavigation';

type WizardStep = 'select' | 'extracting' | 'preview' | 'conflicts' | 'review' | 'done';

interface DocumentImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentDraft: AnalysisData;
  visibilityConfig?: WorkspaceVisibilityConfig | null;
  instrumentsConfig?: InstrumentsConfig;
  userId?: string | null;
  onApplyToDraft: (result: {
    nextDraft: AnalysisData;
    undoRecord: ImportUndoRecord;
    appliedCount: number;
    hiddenAppliedCount: number;
    fileName: string;
  }) => Promise<void> | void;
}

const STEP_LABELS: Array<{ key: WizardStep; num: number; label: string }> = [
  { key: 'select', num: 1, label: 'Select' },
  { key: 'extracting', num: 2, label: 'Extract' },
  { key: 'preview', num: 3, label: 'Preview' },
  { key: 'conflicts', num: 4, label: 'Resolve' },
  { key: 'review', num: 5, label: 'Confirm' },
  { key: 'done', num: 6, label: 'Done' },
];

export const DocumentImportModal: React.FC<DocumentImportModalProps> = ({
  isOpen,
  onClose,
  currentDraft,
  visibilityConfig,
  instrumentsConfig,
  userId,
  onApplyToDraft,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [step, setStep] = useState<WizardStep>('select');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [profile, setProfile] = useState<ImportProfile>('market_structure');
  const [externalAiStatus, setExternalAiStatus] = useState<ExternalMultimodalStatus | null>(null);
  const [useExternalAi, setUseExternalAi] = useState(false);

  const [duplicateWarning, setDuplicateWarning] = useState<{
    fileName: string;
    importedAt: number;
  } | null>(null);

  const [extractProgress, setExtractProgress] = useState(0);
  const [extractMessage, setExtractMessage] = useState('Preparing extraction…');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [proposal, setProposal] = useState<DocumentImportProposal | null>(null);
  const [selection, setSelection] = useState<ImportSelectionConfig | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const [appliedSummary, setAppliedSummary] = useState<{
    appliedCount: number;
    skippedCount: number;
    hiddenAppliedCount: number;
  } | null>(null);

  const activeUserScopeRef = useRef<string>(userId || 'local');
  const activeDraftKeyRef = useRef<string>(currentDraft.originalId || currentDraft.id || 'draft');

  useEffect(() => {
    activeUserScopeRef.current = userId || 'local';
  }, [userId]);

  useEffect(() => {
    activeDraftKeyRef.current = currentDraft.originalId || currentDraft.id || 'draft';
  }, [currentDraft.originalId, currentDraft.id]);

  // Reset transient importer state if modal opens/closes OR active account switches while open
  useEffect(() => {
    if (!isOpen) return;
    setStep('select');
    setSelectedFile(null);
    setProfile('market_structure');
    setUseExternalAi(false);
    setDuplicateWarning(null);
    setExtractProgress(0);
    setExtractMessage('Preparing extraction…');
    setErrorMsg(null);
    setProposal(null);
    setSelection(null);
    setIsApplying(false);
    setAppliedSummary(null);

    checkExternalMultimodalAvailability().then(setExternalAiStatus).catch(() => {});

    return () => {
      abortControllerRef.current?.abort();
    };
  }, [isOpen, userId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && step !== 'extracting') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    const unreg = registerBackHandler(() => {
      if (step === 'extracting') {
        abortControllerRef.current?.abort();
      } else {
        onClose();
      }
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      unreg();
    };
  }, [isOpen, onClose, step]);

  const hiddenTargetInfo = useMemo(() => {
    if (!proposal || !selection) {
      return { hiddenTimeframes: [] as TimeframeId[], retailSectionHidden: false, totalHiddenTargets: 0 };
    }
    return countHiddenImportedTargets(proposal, selection, visibilityConfig ?? currentDraft.visibilityConfig);
  }, [proposal, selection, visibilityConfig, currentDraft.visibilityConfig]);

  if (!isOpen) return null;

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    const capturedScope = activeUserScopeRef.current;
    setErrorMsg(null);
    setDuplicateWarning(null);

    const check = validateImportFile(file);
    if (!check.valid) {
      setSelectedFile(null);
      setErrorMsg(check.error || 'Unsupported file.');
      return;
    }

    setSelectedFile(file);

    try {
      const buf = await file.arrayBuffer();
      const sha = await computeSha256Hex(buf);
      if (activeUserScopeRef.current !== capturedScope) return;
      const existing = await findImportBatchByFingerprint(sha, userId);
      if (activeUserScopeRef.current !== capturedScope) return;
      if (existing) {
        setDuplicateWarning({
          fileName: existing.fileName,
          importedAt: existing.importedAt,
        });
      }
    } catch {
      // Non-blocking fingerprint pre-check
    }
  };

  const handleStartExtraction = async () => {
    if (!selectedFile) return;
    const capturedScope = activeUserScopeRef.current;
    const capturedDraftKey = activeDraftKeyRef.current;
    setErrorMsg(null);
    setStep('extracting');
    setExtractProgress(5);
    setExtractMessage('Starting extraction…');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const extracted = await extractDocumentContent(selectedFile, {
        signal: controller.signal,
        onProgress: (pct, msg) => {
          if (activeUserScopeRef.current !== capturedScope) return;
          setExtractProgress(pct);
          setExtractMessage(msg);
        },
      });

      if (
        activeUserScopeRef.current !== capturedScope ||
        activeDraftKeyRef.current !== capturedDraftKey
      ) {
        return;
      }

      const dup = await findImportBatchByFingerprint(extracted.fingerprintSha256, userId);
      if (activeUserScopeRef.current !== capturedScope) return;
      if (dup) {
        setDuplicateWarning({ fileName: dup.fileName, importedAt: dup.importedAt });
      }

      const builtProposal = parseExtractedTextToProposal({
        rawText: extracted.rawText,
        pageTexts: extracted.pageTexts,
        orderedLines: extracted.orderedLines,
        extractedImages: extracted.extractedImages,
        embeddedSchema: extracted.embeddedSchema,
        pageCount: extracted.pageCount,
        extractionMethod: extracted.extractionMethod,
        profile,
        fileName: selectedFile.name,
        fileType: selectedFile.type || (selectedFile.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/*'),
        fileSizeBytes: selectedFile.size,
        fingerprintSha256: extracted.fingerprintSha256,
        instrumentsConfig,
        warnings: extracted.warnings,
      });

      setProposal(builtProposal);
      setSelection(buildDefaultImportSelection(builtProposal, currentDraft));
      setStep('preview');
    } catch (err: any) {
      if (activeUserScopeRef.current !== capturedScope) return;
      if (err?.name === 'AbortError') {
        setStep('select');
        setErrorMsg('Extraction was cancelled. Your current analysis draft was untouched.');
      } else {
        setStep('select');
        setErrorMsg(err?.message || 'Failed to extract readable content from this document.');
      }
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleCancelExtraction = () => {
    abortControllerRef.current?.abort();
  };

  const handleConfirmApply = async () => {
    if (!proposal || !selection || isApplying) return;
    const capturedScope = activeUserScopeRef.current;
    const capturedDraftKey = activeDraftKeyRef.current;
    setIsApplying(true);
    setErrorMsg(null);

    try {
      if (
        activeUserScopeRef.current !== capturedScope ||
        activeDraftKeyRef.current !== capturedDraftKey
      ) {
        throw new Error(
          'Active account or analysis draft changed during import. Close and re-open the importer to apply safely.'
        );
      }

      const assignedImageIds: Record<string, string> = {};
      for (const img of proposal.extractedImages || []) {
        const target = selection.imageAssignments?.[img.tempId];
        if (!target || target.kind === 'none') continue;
        if (target.kind === 'timeframe' || target.kind === 'retail') {
          assignedImageIds[img.tempId] = await saveImage(
            img.dataUrl,
            img.suggestedLabel || `imported_page_${img.pageRef}.jpg`
          );
        } else if (target.kind === 'scenario') {
          assignedImageIds[img.tempId] = `img_${Date.now()}_${img.tempId}`;
        }
      }

      const { nextDraft, undoRecord, appliedFieldKeys, skippedSections, hiddenAppliedCount } =
        applyImportProposalToDraft(
          currentDraft,
          proposal,
          selection,
          visibilityConfig ?? currentDraft.visibilityConfig,
          assignedImageIds
        );

      const provenance = buildImportBatchProvenance({
        ownerScope: capturedScope,
        targetReportId: capturedDraftKey,
        proposal,
        appliedFieldKeys,
        skippedSections,
      });

      await saveImportBatch(provenance, userId).catch((e) =>
        console.warn('[DocumentImport] Provenance save warning:', e)
      );

      if (
        activeUserScopeRef.current !== capturedScope ||
        activeDraftKeyRef.current !== capturedDraftKey
      ) {
        throw new Error(
          'Active account or analysis draft changed before applying changes. Draft was left untouched.'
        );
      }

      await onApplyToDraft({
        nextDraft,
        undoRecord,
        appliedCount: appliedFieldKeys.length,
        hiddenAppliedCount,
        fileName: proposal.fileName,
      });

      setAppliedSummary({
        appliedCount: appliedFieldKeys.length,
        skippedCount: skippedSections.length,
        hiddenAppliedCount,
      });
      setStep('done');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to apply imported fields to draft.');
    } finally {
      setIsApplying(false);
    }
  };

  const renderConfidenceBadge = (conf: 'high' | 'medium' | 'low') => {
    const cls =
      conf === 'high'
        ? 'bg-emerald-pale text-bullish border-emerald-500/30'
        : conf === 'medium'
        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-400/50'
        : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-400/50';
    return (
      <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${cls}`}>
        {conf}
      </span>
    );
  };

  const detectedTfKeys = proposal ? (Object.keys(proposal.timeframes) as TimeframeId[]) : [];
  const detectedMetaKeys = proposal
    ? (['pair', 'date', 'session', 'title', 'overallNotes'] as const).filter(
        (k) => Boolean(proposal.metadata[k])
      )
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import Analysis from PDF or Image"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs"
      onClick={() => {
        if (step !== 'extracting') onClose();
      }}
    >
      <div
        className="w-full max-w-2xl bg-app-main border border-app rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3 border-b border-app bg-app-secondary flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-emerald-theme shrink-0" />
            <h3 className="text-sm font-bold text-app-main truncate">
              Import Analysis from PDF or Image
            </h3>
          </div>
          {step !== 'extracting' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close import dialog"
              className="p-1.5 text-app-secondary hover:text-app-main rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Stepper */}
        <div className="px-4 sm:px-6 py-2 border-b border-app bg-app-field/50 flex items-center gap-1.5 overflow-x-auto text-[11px]">
          {STEP_LABELS.map((s) => {
            const active = s.key === step;
            const currentIdx = STEP_LABELS.findIndex((x) => x.key === step);
            const itemIdx = STEP_LABELS.findIndex((x) => x.key === s.key);
            const passed = itemIdx < currentIdx;
            return (
              <span
                key={s.key}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded whitespace-nowrap font-semibold ${
                  active
                    ? 'bg-emerald-theme text-white'
                    : passed
                    ? 'bg-emerald-pale text-bullish'
                    : 'text-app-secondary'
                }`}
              >
                <span className="tabular-nums">{s.num}.</span>
                <span>{s.label}</span>
              </span>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs text-app-main flex-1">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {duplicateWarning && step !== 'done' && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Identical file already imported earlier</div>
                <div className="text-[11px] opacity-90">
                  SHA-256 fingerprint matches &ldquo;{duplicateWarning.fileName}&rdquo; imported on{' '}
                  {new Date(duplicateWarning.importedAt).toLocaleString()}. You can still preview and review diffs before applying.
                </div>
              </div>
            </div>
          )}

          {/* STEP 1: SELECT FILE & PROFILE */}
          {step === 'select' && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-dashed border-app bg-app-secondary/40 text-center space-y-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={handleFilePicked}
                  className="hidden"
                  data-testid="document-import-file-input"
                />
                <Upload className="w-7 h-7 text-emerald-theme mx-auto" />
                <div className="space-y-1">
                  <div className="font-bold text-sm text-app-main">
                    {selectedFile ? selectedFile.name : 'Choose a PDF report or chart/notes image'}
                  </div>
                  <p className="text-[11px] text-app-secondary">
                    Accepted: PDF (up to 15 pages), PNG, JPG, JPEG, WEBP — max 15 MB.
                    Applies to your open draft only; nothing saves automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-app-main bg-app-main border border-app hover:bg-app-field rounded transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-theme" />
                  {selectedFile ? 'Choose Different File' : 'Select PDF or Image'}
                </button>
              </div>

              {/* Interpretation Profile */}
              <div className="space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-app-secondary">
                  Interpretation Profile
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setProfile('market_structure')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      profile === 'market_structure'
                        ? 'border-emerald-600 bg-emerald-pale/50'
                        : 'border-app bg-app-secondary/40 hover:bg-app-field'
                    }`}
                  >
                    <div className="font-bold text-app-main">Market Structure</div>
                    <p className="text-[11px] text-app-secondary mt-0.5">
                      Prioritizes multi-timeframe bias, PMH/PWH/PDH levels, swing/internal structure, and planned scenarios.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setProfile('retail_strategy')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      profile === 'retail_strategy'
                        ? 'border-emerald-600 bg-emerald-pale/50'
                        : 'border-app bg-app-secondary/40 hover:bg-app-field'
                    }`}
                  >
                    <div className="font-bold text-app-main">Retail Strategy</div>
                    <p className="text-[11px] text-app-secondary mt-0.5">
                      Also maps detected chart patterns and user-recorded indicator observations into the Retail Strategy section.
                    </p>
                  </button>
                </div>
              </div>

              {/* Honest External Multimodal Capability Check */}
              <div className="p-3 rounded-lg border border-app bg-app-field space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-app-main">
                    <Cpu className="w-3.5 h-3.5 text-app-secondary" />
                    <span>Optional External Multimodal AI</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-app-secondary">
                    <input
                      type="checkbox"
                      checked={useExternalAi}
                      disabled={!externalAiStatus?.available}
                      onChange={(e) => setUseExternalAi(e.target.checked)}
                    />
                    <span>{externalAiStatus?.available ? 'Enabled' : 'Unavailable'}</span>
                  </label>
                </div>
                <p className="text-[11px] text-app-secondary leading-relaxed">
                  {externalAiStatus?.reason ||
                    'Checking extraction capabilities… Selectable PDF text extraction runs offline; image/scanned-PDF OCR downloads the English model on first use and caches it locally.'}
                </p>
              </div>
            </div>
          )}

          {/* STEP 2: EXTRACTING */}
          {step === 'extracting' && (
            <div className="py-8 text-center space-y-4">
              <Loader2 className="w-8 h-8 text-emerald-theme animate-spin mx-auto" />
              <div className="space-y-1">
                <div className="text-sm font-bold text-app-main">{extractMessage}</div>
                <div className="text-xs text-app-secondary tabular-nums">{extractProgress}%</div>
              </div>
              <div className="w-full max-w-md mx-auto h-2 rounded-full bg-app-field border border-app overflow-hidden">
                <div
                  className="h-full bg-emerald-theme transition-all duration-200"
                  style={{ width: `${Math.min(100, Math.max(5, extractProgress))}%` }}
                />
              </div>
              <button
                type="button"
                onClick={handleCancelExtraction}
                className="px-4 py-2 text-xs font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/30 border border-rose-300 rounded cursor-pointer"
              >
                Cancel Extraction
              </button>
            </div>
          )}

          {/* STEP 3: PREVIEW & UNMAPPED NOTES */}
          {step === 'preview' && proposal && (
            <div className="space-y-4">
              <div className="p-3 rounded-lg bg-app-secondary border border-app flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-app-main">{proposal.fileName}</div>
                  <div className="text-[11px] text-app-secondary">
                    Method:{' '}
                    <strong>
                      {proposal.extractionMethod === 'pdf_text' ? 'PDF Text Layer' : 'Local OCR'}
                    </strong>{' '}
                    • {proposal.pageCount} page{proposal.pageCount === 1 ? '' : 's'} • Profile:{' '}
                    <strong>
                      {proposal.profile === 'market_structure' ? 'Market Structure' : 'Retail Strategy'}
                    </strong>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-app-secondary">
                  SHA-256: {proposal.fingerprintSha256.slice(0, 12)}…
                </span>
              </div>

              {proposal.warnings.length > 0 && (
                <div className="p-2.5 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-[11px] space-y-1">
                  {proposal.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {/* Summary Counts */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded bg-app-field border border-app">
                  <span className="text-[10px] text-app-secondary block">Metadata Fields</span>
                  <strong className="text-sm tabular-nums">{detectedMetaKeys.length}</strong>
                </div>
                <div className="p-2.5 rounded bg-app-field border border-app">
                  <span className="text-[10px] text-app-secondary block">Timeframes</span>
                  <strong className="text-sm tabular-nums">{detectedTfKeys.length}</strong>
                </div>
                <div className="p-2.5 rounded bg-app-field border border-app">
                  <span className="text-[10px] text-app-secondary block">Scenarios</span>
                  <strong className="text-sm tabular-nums">{proposal.scenarios.length}</strong>
                </div>
                <div className="p-2.5 rounded bg-app-field border border-app">
                  <span className="text-[10px] text-app-secondary block">Retail Observations</span>
                  <strong className="text-sm tabular-nums">{proposal.retailStrategies.length}</strong>
                </div>
              </div>

              {/* Mapped Preview Highlights */}
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {detectedMetaKeys.map((k) => {
                  const m = proposal.metadata[k]!;
                  return (
                    <div
                      key={k}
                      className="p-2.5 rounded border border-app bg-app-secondary/40 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase font-bold text-app-secondary">
                          Metadata: {k}
                        </span>
                        <div className="font-semibold text-app-main truncate">{m.value}</div>
                      </div>
                      {renderConfidenceBadge(m.confidence)}
                    </div>
                  );
                })}

                {detectedTfKeys.map((tf) => {
                  const t = proposal.timeframes[tf]!;
                  return (
                    <div key={tf} className="p-2.5 rounded border border-app bg-app-secondary/40 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-app-main">
                          {getTimeframeDisplayLabel(tf)}{' '}
                          {t.overallBias && (
                            <span className="text-emerald-theme">— {t.overallBias}</span>
                          )}
                        </span>
                        {renderConfidenceBadge(t.confidence)}
                      </div>
                      {t.uncertaintyReason && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300">
                          ⚠ {t.uncertaintyReason}
                        </div>
                      )}
                      {t.note && <p className="text-[11px] text-app-secondary">{t.note}</p>}
                    </div>
                  );
                })}

                {proposal.scenarios.map((sc) => (
                  <div key={sc.tempId} className="p-2.5 rounded border border-app bg-app-secondary/40 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-app-main">
                        {sc.label} {sc.direction ? `(${sc.direction})` : ''}
                      </span>
                      {renderConfidenceBadge(sc.confidence)}
                    </div>
                    {sc.description && <p className="text-[11px] text-app-secondary">{sc.description}</p>}
                  </div>
                ))}

                {proposal.retailStrategies.map((rs) => (
                  <div key={rs.tempId} className="p-2.5 rounded border border-app bg-app-secondary/40 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-app-main">
                        [{rs.type === 'chart_pattern' ? 'Pattern' : 'Indicator'} |{' '}
                        {getTimeframeDisplayLabel(rs.timeframe)}] {rs.title}
                      </span>
                      {renderConfidenceBadge(rs.confidence)}
                    </div>
                    {rs.uncertaintyReason && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300">
                        ⚠ {rs.uncertaintyReason}
                      </div>
                    )}
                    <p className="text-[11px] text-app-secondary">{rs.notes}</p>
                  </div>
                ))}
              </div>

              {/* Extracted Chart Images preview */}
              {proposal.extractedImages && proposal.extractedImages.length > 0 && (
                <div
                  data-testid="import-preview-images"
                  className="p-3 rounded-lg border border-app bg-app-secondary/40 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-bold text-app-main">
                      <ImageIcon className="w-3.5 h-3.5 text-emerald-theme" />
                      <span>Extracted Chart Images ({proposal.extractedImages.length})</span>
                    </div>
                    <span className="text-[11px] text-app-secondary">
                      Not auto-attached — assign manually in next step
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {proposal.extractedImages.map((img) => (
                      <div
                        key={img.tempId}
                        className="p-1.5 rounded border border-app bg-app-main space-y-1"
                      >
                        <img
                          src={img.dataUrl}
                          alt={img.suggestedLabel || `Extracted page ${img.pageRef}`}
                          className="w-20 h-14 object-cover rounded"
                        />
                        <div className="text-[10px] text-app-secondary text-center">
                          Page {img.pageRef}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Unmapped Source Notes */}
              {proposal.unmappedNotes.length > 0 && (
                <div className="p-3 rounded-lg border border-app bg-app-field space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-app-secondary">
                    Unmapped Source Notes ({proposal.unmappedNotes.length})
                  </div>
                  <p className="text-[11px] text-app-secondary">
                    These extracted lines were not forced into structured fields and remain visible for manual reference:
                  </p>
                  <div className="max-h-28 overflow-y-auto text-[11px] font-mono text-app-main/85 space-y-0.5 bg-app-main p-2 rounded border border-app">
                    {proposal.unmappedNotes.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: CONFLICT RESOLUTION */}
          {step === 'conflicts' && proposal && selection && (
            <div className="space-y-4">
              {/* Metadata resolution */}
              {detectedMetaKeys.length > 0 && (
                <div className="p-3 rounded-lg border border-app bg-app-secondary/40 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-app-main">Report Metadata</span>
                    <select
                      value={selection.metadataMode}
                      onChange={(e) =>
                        setSelection({
                          ...selection,
                          metadataMode: e.target.value as ImportConflictMode,
                        })
                      }
                      aria-label="Metadata conflict resolution"
                      className="px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main cursor-pointer"
                    >
                      <option value="fill_empty">Fill empty only</option>
                      <option value="replace">Replace explicitly selected</option>
                      <option value="skip">Skip section</option>
                    </select>
                  </div>
                  {selection.metadataMode !== 'skip' && (
                    <div className="space-y-1.5">
                      {detectedMetaKeys.map((k) => {
                        const checked = selection.selectedMetadataKeys.includes(k);
                        const existingVal = String((currentDraft as any)[k] || '—');
                        const proposedVal = proposal.metadata[k]!.value;
                        return (
                          <label
                            key={k}
                            className="flex items-start gap-2 p-2 rounded bg-app-main border border-app cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const nextKeys = e.target.checked
                                  ? [...selection.selectedMetadataKeys, k]
                                  : selection.selectedMetadataKeys.filter((x) => x !== k);
                                setSelection({ ...selection, selectedMetadataKeys: nextKeys });
                              }}
                              className="mt-0.5"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="font-semibold uppercase text-[10px] text-app-secondary">
                                {k}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
                                <span className="text-app-secondary truncate">
                                  Existing: <strong>{existingVal}</strong>
                                </span>
                                <span className="text-emerald-theme truncate">
                                  Proposed: <strong>{proposedVal}</strong>
                                </span>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Timeframes resolution */}
              {detectedTfKeys.length > 0 && (
                <div className="p-3 rounded-lg border border-app bg-app-secondary/40 space-y-2.5">
                  <div className="font-bold text-app-main">Timeframes ({detectedTfKeys.length})</div>
                  <div className="space-y-2">
                    {detectedTfKeys.map((tf) => {
                      const mode = selection.timeframeModes[tf] || 'fill_empty';
                      const existingTf = currentDraft.timeframes?.[tf];
                      const proposedTf = proposal.timeframes[tf]!;
                      return (
                        <div
                          key={tf}
                          className="p-2.5 rounded bg-app-main border border-app flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-bold text-app-main">
                              {getTimeframeDisplayLabel(tf)}
                            </div>
                            <div className="text-[11px] text-app-secondary">
                              Existing Bias: <strong>{existingTf?.overallBias || 'Empty'}</strong> → Proposed:{' '}
                              <strong className="text-emerald-theme">
                                {proposedTf.overallBias || 'Notes/Levels'}
                              </strong>
                            </div>
                          </div>
                          <select
                            value={mode}
                            onChange={(e) =>
                              setSelection({
                                ...selection,
                                timeframeModes: {
                                  ...selection.timeframeModes,
                                  [tf]: e.target.value as ImportConflictMode,
                                },
                              })
                            }
                            aria-label={`${tf} conflict resolution`}
                            className="px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main cursor-pointer shrink-0"
                          >
                            <option value="fill_empty">Fill empty only</option>
                            <option value="replace">Replace existing</option>
                            <option value="skip">Skip timeframe</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Scenarios resolution */}
              {proposal.scenarios.length > 0 && (
                <div className="p-3 rounded-lg border border-app bg-app-secondary/40 space-y-2.5">
                  <div className="font-bold text-app-main">
                    Planned Scenarios ({proposal.scenarios.length})
                  </div>
                  <div className="space-y-2">
                    {proposal.scenarios.map((sc) => {
                      const res = selection.scenarioResolutions[sc.tempId] || {
                        include: true,
                        action: 'add_new' as ScenarioConflictAction,
                      };
                      const existingList = currentDraft.scenarios || [];
                      return (
                        <div
                          key={sc.tempId}
                          className="p-2.5 rounded bg-app-main border border-app space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-app-main">
                              {sc.label} {sc.direction ? `(${sc.direction})` : ''}
                            </span>
                            <select
                              value={res.action}
                              onChange={(e) => {
                                const act = e.target.value as ScenarioConflictAction;
                                setSelection({
                                  ...selection,
                                  scenarioResolutions: {
                                    ...selection.scenarioResolutions,
                                    [sc.tempId]: {
                                      include: act !== 'skip',
                                      action: act,
                                      targetScenarioId:
                                        act === 'update_existing'
                                          ? res.targetScenarioId || existingList[0]?.id
                                          : undefined,
                                    },
                                  },
                                });
                              }}
                              className="px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main cursor-pointer"
                            >
                              <option value="add_new">Add as new scenario</option>
                              {existingList.length > 0 && (
                                <option value="update_existing">Update existing scenario</option>
                              )}
                              <option value="skip">Skip scenario</option>
                            </select>
                          </div>

                          {res.action === 'update_existing' && existingList.length > 0 && (
                            <select
                              value={res.targetScenarioId || ''}
                              onChange={(e) =>
                                setSelection({
                                  ...selection,
                                  scenarioResolutions: {
                                    ...selection.scenarioResolutions,
                                    [sc.tempId]: {
                                      ...res,
                                      targetScenarioId: e.target.value,
                                    },
                                  },
                                })
                              }
                              className="w-full px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main cursor-pointer"
                            >
                              {existingList.map((ex) => (
                                <option key={ex.id} value={ex.id}>
                                  Update: {ex.label} ({ex.direction || 'No direction'})
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Retail Strategy resolution */}
              {proposal.retailStrategies.length > 0 && (
                <div className="p-3 rounded-lg border border-app bg-app-secondary/40 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-app-main">
                      Retail Strategy Observations ({proposal.retailStrategies.length})
                    </span>
                    <select
                      value={selection.retailStrategyMode}
                      onChange={(e) =>
                        setSelection({
                          ...selection,
                          retailStrategyMode: e.target.value as 'add' | 'skip',
                        })
                      }
                      className="px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main cursor-pointer"
                    >
                      <option value="add">Add selected observations</option>
                      <option value="skip">Skip section</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Extracted Images manual target assignment (never auto-assigned) */}
              {proposal.extractedImages && proposal.extractedImages.length > 0 && (
                <div
                  data-testid="import-extracted-images-section"
                  className="p-3 rounded-lg border border-app bg-app-secondary/40 space-y-2.5"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 font-bold text-app-main">
                      <ImageIcon className="w-3.5 h-3.5 text-emerald-theme" />
                      <span>Extracted Chart Images ({proposal.extractedImages.length}) — Manual Assignment</span>
                    </div>
                    <p className="text-[11px] text-app-secondary">
                      Extracted PDF images stay skipped by default. Choose a target section only where you want an image attached.
                    </p>
                  </div>
                  <div className="space-y-2">
                    {proposal.extractedImages.map((img) => {
                      const currentTarget: ImportImageTarget =
                        selection.imageAssignments?.[img.tempId] || { kind: 'none' };
                      const encodedVal =
                        currentTarget.kind === 'timeframe'
                          ? `tf::${currentTarget.timeframe}`
                          : currentTarget.kind === 'scenario'
                          ? `scn::${currentTarget.scenarioTempIdOrId}`
                          : currentTarget.kind === 'retail'
                          ? `rs::${currentTarget.retailTempId}`
                          : 'none';

                      const activeScenarioTargets: Array<{ key: string; label: string }> = [];
                      proposal.scenarios.forEach((sc) => {
                        const res = selection.scenarioResolutions[sc.tempId];
                        if (res && res.include && res.action !== 'skip') {
                          activeScenarioTargets.push({
                            key: sc.tempId,
                            label: `${sc.label}${sc.direction ? ` (${sc.direction})` : ''} [Imported]`,
                          });
                        }
                      });
                      (currentDraft.scenarios || []).forEach((ex) => {
                        const beingUpdated = proposal.scenarios.some((sc) => {
                          const res = selection.scenarioResolutions[sc.tempId];
                          return res?.action === 'update_existing' && res.targetScenarioId === ex.id;
                        });
                        if (!beingUpdated) {
                          activeScenarioTargets.push({
                            key: ex.id,
                            label: `${ex.label}${ex.direction ? ` (${ex.direction})` : ''} [Existing]`,
                          });
                        }
                      });

                      const activeRetailTargets: Array<{ key: string; label: string }> = [];
                      if (selection.retailStrategyMode === 'add') {
                        const selRs = new Set(selection.selectedRetailTempIds);
                        proposal.retailStrategies.forEach((rs) => {
                          if (selRs.has(rs.tempId)) {
                            activeRetailTargets.push({
                              key: rs.tempId,
                              label: `${rs.title} (${getTimeframeDisplayLabel(rs.timeframe)}) [Imported]`,
                            });
                          }
                        });
                      }
                      (currentDraft.retailStrategies || []).forEach((rs) => {
                        activeRetailTargets.push({
                          key: rs.id,
                          label: `${rs.title} (${getTimeframeDisplayLabel(rs.timeframe)}) [Existing]`,
                        });
                      });

                      return (
                        <div
                          key={img.tempId}
                          className="p-2.5 rounded bg-app-main border border-app flex flex-col sm:flex-row sm:items-center gap-2.5"
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.suggestedLabel || `Page ${img.pageRef}`}
                            className="w-24 h-16 object-cover rounded border border-app shrink-0"
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="text-[11px] font-semibold text-app-main">
                              {img.suggestedLabel || `Extracted Image (Page ${img.pageRef})`}
                            </div>
                            <div className="text-[10px] text-app-secondary">
                              Page {img.pageRef}
                              {img.width > 0 && img.height > 0 ? ` • ${img.width}×${img.height}px` : ''}
                            </div>
                            <select
                              aria-label={`Assign extracted image from page ${img.pageRef}`}
                              value={encodedVal}
                              onChange={(e) => {
                                const val = e.target.value;
                                let nextTarget: ImportImageTarget = { kind: 'none' };
                                if (val.startsWith('tf::')) {
                                  nextTarget = { kind: 'timeframe', timeframe: val.slice(4) as TimeframeId };
                                } else if (val.startsWith('scn::')) {
                                  nextTarget = { kind: 'scenario', scenarioTempIdOrId: val.slice(5) };
                                } else if (val.startsWith('rs::')) {
                                  nextTarget = { kind: 'retail', retailTempId: val.slice(4) };
                                }
                                setSelection({
                                  ...selection,
                                  imageAssignments: {
                                    ...(selection.imageAssignments || {}),
                                    [img.tempId]: nextTarget,
                                  },
                                });
                              }}
                              className="w-full px-2.5 py-1 text-xs bg-app-field border border-app rounded text-app-main cursor-pointer"
                            >
                              <option value="none">Do not attach (skip)</option>
                              <optgroup label="Timeframe Charts">
                                {ALL_TIMEFRAME_ORDER.map((tf) => (
                                  <option key={tf} value={`tf::${tf}`}>
                                    {getTimeframeDisplayLabel(tf)} Chart
                                  </option>
                                ))}
                              </optgroup>
                              {activeScenarioTargets.length > 0 && (
                                <optgroup label="Planned Scenarios">
                                  {activeScenarioTargets.map((sc) => (
                                    <option key={sc.key} value={`scn::${sc.key}`}>
                                      {sc.label}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              {activeRetailTargets.length > 0 && (
                                <optgroup label="Retail Setups">
                                  {activeRetailTargets.map((rs) => (
                                    <option key={rs.key} value={`rs::${rs.key}`}>
                                      {rs.label}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 5: REVIEW & CONFIRM */}
          {step === 'review' && proposal && selection && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-pale/30 space-y-1.5">
                <div className="font-bold text-app-main">
                  Ready to apply to your open draft
                </div>
                <p className="text-[11px] text-app-secondary leading-relaxed">
                  Changes apply strictly to your open draft and will NOT auto-save or overwrite any saved report until you explicitly click <strong>Save</strong>. A single <strong>Undo Last Import</strong> button will be available afterward.
                </p>
              </div>

              {hiddenTargetInfo.totalHiddenTargets > 0 && (
                <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <EyeOff className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="text-[11px] leading-relaxed">
                    <strong>Hidden target notice:</strong> Imported data includes{' '}
                    {hiddenTargetInfo.hiddenTimeframes.length > 0 && (
                      <span>
                        timeframe(s){' '}
                        <strong>
                          {hiddenTargetInfo.hiddenTimeframes
                            .map((t) => getTimeframeDisplayLabel(t))
                            .join(', ')}
                        </strong>
                      </span>
                    )}
                    {hiddenTargetInfo.hiddenTimeframes.length > 0 &&
                      hiddenTargetInfo.retailSectionHidden &&
                      ' and '}
                    {hiddenTargetInfo.retailSectionHidden && (
                      <span>the Retail Strategy section</span>
                    )}{' '}
                    currently hidden in Settings. Your Workspace visibility toggles will NOT be altered, and the data is safely preserved in your draft.
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 6: DONE */}
          {step === 'done' && appliedSummary && (
            <div className="py-6 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-emerald-theme mx-auto" />
              <div className="space-y-1">
                <div className="text-base font-bold text-app-main">
                  Imported {appliedSummary.appliedCount} field{appliedSummary.appliedCount === 1 ? '' : 's'} into Open Draft
                </div>
                <p className="text-xs text-app-secondary max-w-md mx-auto">
                  Review the imported fields inside your analysis draft. You can click{' '}
                  <strong>Undo Last Import</strong> at the top of the workspace if needed, or click{' '}
                  <strong>Save</strong> when ready.
                </p>
                {appliedSummary.hiddenAppliedCount > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    ({appliedSummary.hiddenAppliedCount} hidden timeframe/section target kept in draft without modifying Settings visibility.)
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-app bg-app-secondary flex flex-wrap items-center justify-between gap-2">
          {step === 'select' && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-app-secondary hover:text-app-main rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!selectedFile}
                onClick={handleStartExtraction}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded transition-colors cursor-pointer disabled:opacity-45"
              >
                <span>Extract &amp; Preview</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {step === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setStep('select')}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-app-secondary hover:text-app-main rounded cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep('conflicts')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded cursor-pointer"
              >
                <span>Resolve Conflicts</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {step === 'conflicts' && (
            <>
              <button
                type="button"
                onClick={() => setStep('preview')}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-app-secondary hover:text-app-main rounded cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep('review')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded cursor-pointer"
              >
                <span>Review &amp; Confirm</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {step === 'review' && (
            <>
              <button
                type="button"
                onClick={() => setStep('conflicts')}
                disabled={isApplying}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-app-secondary hover:text-app-main rounded cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirmApply}
                disabled={isApplying}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isApplying ? 'Applying…' : 'Apply to Open Draft'}</span>
              </button>
            </>
          )}

          {step === 'done' && (
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-theme bg-emerald-theme-hover rounded cursor-pointer"
              >
                Close &amp; Review Draft
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
