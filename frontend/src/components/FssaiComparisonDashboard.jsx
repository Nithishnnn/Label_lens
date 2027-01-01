import React, { useMemo, useState, useEffect } from 'react';
import {
  ShieldCheck, AlertTriangle, CheckCircle2, XCircle, ChevronDown,
  ChevronRight, ScanBarcode, Package, FileWarning, HeartPulse,
  Check, Eye, Image as ImageIcon, Edit3, Save, X, Info, Scale,
  FlaskConical, HelpCircle, Volume2, Pause, Play, Square, Globe,
  Download, FileJson, FileSpreadsheet, FileText, Printer, Copy,
  ArrowRight, PackageCheck, BookOpen
} from 'lucide-react';
import {
  isMeaningfulValue,
  validateNutritionTable,
  buildOcrErrorCandidates,
  buildSimpleFssaiFindings,
  buildIngredientFindings,
  buildPackagingChecklist,
  buildHealthObservations,
} from '../lib/nutritionValidator';
import { saveOcrCorrection } from '../lib/api';
import { useLanguage } from '../context/LanguageContext';
import { SUPPORTED_LANGUAGES, generateLocalizedSummaryText } from '../lib/i18n';
import FssaiRulesVisual from './FssaiRulesVisual';
import HealthInsightsPanel from './HealthInsightsPanel';
import OcrVerificationDashboard from './OcrVerificationDashboard';
import SugarClaimsVerification from './SugarClaimsVerification';

// Consistent 4-state result system: GREEN / YELLOW / RED / GREY
const BADGE_CLASS = {
  green: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  yellow: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  red: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  grey: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/[0.12]',
};

const ROW_TINT = {
  green: 'hover:bg-emerald-50/40 dark:hover:bg-emerald-500/[0.04]',
  yellow: 'bg-amber-50/25 hover:bg-amber-50/55 dark:bg-amber-500/[0.03]',
  red: 'bg-rose-50/35 hover:bg-rose-50/65 dark:bg-rose-500/[0.05]',
  grey: 'bg-slate-50/40 hover:bg-slate-100/50 dark:bg-white/[0.01]',
};

const VALID_SECTIONS = new Set([
  'overview',
  'fssai-rules',
  'nutrition',
  'ingredients',
  'claims-verification',
  'packaging',
  'health',
  'ocr-verification',
  'audit-summary',
]);

export default function FssaiComparisonDashboard({
  auditData,
  activeSection = 'overview',
  onSectionChange = () => {},
  statusNotifications = null,
  cleanTitle,
  brand,
  manufacturer,
  category,
  netQuantity,
  fssaiLic,
  barcodeVal,
  mfgDate,
  expiryDate,
  batchNo,
  vegDetected,
  nonVegDetected,
  rawNutrition,
  onDownloadPdf,
  downloadingPdf,
  onDownloadJson,
  onDownloadCsv,
  onDownloadTxt,
  onPrint,
  onNavigateToComplaints,
}) {
  const { speakAudit, pauseAudio, resumeAudio, stopAudio, isSpeaking, isPaused } = useLanguage();

  const [expandedNutrients, setExpandedNutrients] = useState({});
  const [expandedLearnMore, setExpandedLearnMore] = useState({});
  const [editingCandidateId, setEditingCandidateId] = useState(null);
  const [draftValue, setDraftValue] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [saveNotice, setSaveNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [corrections, setCorrections] = useState([]);
  const [summaryLang, setSummaryLang] = useState('en');
  const [copiedText, setCopiedText] = useState(false);

  const currentTab = VALID_SECTIONS.has(activeSection) ? activeSection : 'overview';

  const scanId = auditData?.scan_id || auditData?.audit_id || null;
  const isUuidScan = typeof scanId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scanId);
  const localCorrKey = `labellens_ocr_corrections_${scanId || cleanTitle}`;

  useEffect(() => {
    const fromAudit = Array.isArray(auditData?.ocr_corrections) ? auditData.ocr_corrections : [];
    if (fromAudit.length > 0) {
      setCorrections(fromAudit);
      return;
    }
    try {
      const cached = localStorage.getItem(localCorrKey);
      setCorrections(cached ? JSON.parse(cached) : []);
    } catch {
      setCorrections([]);
    }
  }, [auditData?.scan_id, auditData?.ocr_corrections, localCorrKey]);

  const nutritionValidation = useMemo(
    () => validateNutritionTable(rawNutrition, netQuantity),
    [rawNutrition, netQuantity]
  );
  const ocrCandidates = useMemo(
    () => buildOcrErrorCandidates(auditData, nutritionValidation),
    [auditData, nutritionValidation]
  );
  const fssaiFindings = useMemo(
    () => buildSimpleFssaiFindings(auditData, nutritionValidation),
    [auditData, nutritionValidation]
  );
  const ingredientRows = useMemo(
    () => buildIngredientFindings(auditData),
    [auditData]
  );
  const packagingChecklist = useMemo(
    () => buildPackagingChecklist(auditData, nutritionValidation),
    [auditData, nutritionValidation]
  );
  const healthObs = useMemo(
    () => buildHealthObservations(auditData, nutritionValidation),
    [auditData, nutritionValidation]
  );

  // Separate clear summary metrics (NO misleading combined single score!)
  const fssaiViolationsCount = fssaiFindings.filter((f) => f.status === 'red').length;
  const fssaiReviewCount = fssaiFindings.filter((f) => f.status === 'yellow').length;
  const fssaiPassCount = fssaiFindings.filter((f) => f.status === 'green').length;
  const pkgPresentCount = packagingChecklist.filter((p) => p.status === 'green').length;
  const pkgMissingCount = packagingChecklist.filter((p) => p.status !== 'green').length;

  const rawOcrConf = auditData?.ocr_metadata?.average_confidence;
  const ocrPct = typeof rawOcrConf === 'number' && Number.isFinite(rawOcrConf)
    ? Math.round((rawOcrConf <= 1 ? rawOcrConf * 100 : rawOcrConf) * 10) / 10
    : null;

  const overallResult = fssaiViolationsCount > 0 || nutritionValidation.summary.invalid > 0
    ? { label: 'Action Needed', tone: 'red', desc: 'Verified violation(s) or invalid value(s) need attention.' }
    : fssaiReviewCount > 0
    ? { label: 'Needs Review', tone: 'yellow', desc: 'Some declarations could not be verified from the uploaded photo(s).' }
    : { label: 'Looks Compliant', tone: 'green', desc: 'All checked declarations were found and passed basic checks.' };

  const productImageUrl = auditData?.image_signed_url
    || (Array.isArray(auditData?.image_signed_urls) ? auditData.image_signed_urls[0] : null)
    || null;

  const openCorrectionEditor = (cand) => {
    const existing = corrections.find((c) => c.id === cand.id);
    setEditingCandidateId(cand.id);
    setDraftValue(existing?.corrected_value ?? cand.suggestedValue ?? '');
    setDraftNote(existing?.note ?? '');
    setSaveError('');
    setSaveNotice('');
  };

  const handleSaveCorrection = async (cand) => {
    const trimmed = draftValue.trim();
    if (!trimmed) {
      setSaveError('Please enter the verified text printed on the package.');
      return;
    }
    setSavingId(cand.id);
    setSaveError('');
    setSaveNotice('');
    const payload = {
      id: cand.id,
      field: cand.field,
      original_value: cand.originalValue,
      corrected_value: trimmed,
      ocr_confidence: cand.confidence,
      error_type: cand.errorType,
      image_reference: cand.imageReference,
      note: draftNote.trim(),
      verified_at: new Date().toISOString(),
    };
    try {
      if (isUuidScan) {
        const saved = await saveOcrCorrection(scanId, payload);
        setCorrections(saved);
        setSaveNotice(`Saved verified correction for "${cand.field}". Original OCR text stays unchanged.`);
      } else {
        const next = [payload, ...corrections.filter((c) => c.id !== cand.id)];
        setCorrections(next);
        localStorage.setItem(localCorrKey, JSON.stringify(next));
        setSaveNotice(`Saved verified correction for "${cand.field}". Original OCR text stays unchanged.`);
      }
      setEditingCandidateId(null);
    } catch {
      const next = [payload, ...corrections.filter((c) => c.id !== cand.id)];
      setCorrections(next);
      try { localStorage.setItem(localCorrKey, JSON.stringify(next)); } catch {}
      setSaveNotice('Unable to save online right now. Correction saved locally without changing original OCR text.');
      setEditingCandidateId(null);
    } finally {
      setSavingId(null);
    }
  };

  const copyOcrText = () => {
    navigator.clipboard.writeText(auditData?.raw_ocr_text || '');
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  };

  const currentLangObj = SUPPORTED_LANGUAGES.find((l) => l.code === summaryLang) || SUPPORTED_LANGUAGES[0];

  const renderBadgeIcon = (tone) => {
    if (tone === 'green') return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;
    if (tone === 'yellow') return <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
    if (tone === 'red') return <XCircle className="w-3.5 h-3.5 shrink-0" />;
    return <HelpCircle className="w-3.5 h-3.5 shrink-0" />;
  };

  return (
    <div className="space-y-4 w-full min-w-0">
      {/* ================================================================= */}
      {/* TAB 1: OVERVIEW (Notifications + Product Info + 4 Summary Cards)  */}
      {/* ================================================================= */}
      {currentTab === 'overview' && (
        <div className="space-y-4">
          {statusNotifications && (
            statusNotifications.isSaved
            || statusNotifications.isSaveFailed
            || statusNotifications.retryErrorMsg
            || statusNotifications.needsLoginToSave
            || statusNotifications.ocrNeedsAttention
          ) && (
            <div className="no-print flex flex-wrap items-center gap-2">
              {statusNotifications.isSaved && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{statusNotifications.retrySavedMsg || 'Inspection saved successfully.'}</span>
                </div>
              )}

              {statusNotifications.ocrNeedsAttention && (
                <div
                  title="Some ingredients could not be clearly detected. Please verify the label image."
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Ingredients need manual verification.</span>
                </div>
              )}

              {(statusNotifications.isSaveFailed || statusNotifications.retryErrorMsg) && (
                <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/30 text-[11px] font-semibold text-rose-800 dark:text-rose-300">
                  <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>{statusNotifications.retryErrorMsg || 'Unable to save inspection. Please try again.'}</span>
                  <button
                    type="button"
                    onClick={statusNotifications.onRetrySave}
                    disabled={statusNotifications.retryingSave}
                    className="px-2 py-0.5 rounded bg-[#0C2340] hover:bg-[#15325B] text-white font-bold text-[10px] cursor-pointer disabled:opacity-60"
                  >
                    {statusNotifications.retryingSave ? 'Saving…' : 'Retry Save'}
                  </button>
                </div>
              )}

              {statusNotifications.needsLoginToSave && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-500/30 text-[11px] font-semibold text-blue-800 dark:text-blue-200">
                  <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>Please log in to save your inspection.</span>
                </div>
              )}
            </div>
          )}

          <div className="app-card p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-white/[0.08] pb-3">
              <div className="flex items-center gap-2">
                <Package className="w-5 h-5 text-emerald-600 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#0C2340] dark:text-white">Product Information</h2>
                  <p className="text-xs text-slate-500">All packaging details read from the uploaded food label photo(s).</p>
                </div>
              </div>
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                vegDetected ? BADGE_CLASS.green : nonVegDetected ? BADGE_CLASS.yellow : BADGE_CLASS.grey
              }`}>
                {vegDetected ? '● Vegetarian Mark Detected' : nonVegDetected ? '▲ Non-Vegetarian Mark Detected' : 'Veg / Non-Veg Not Detected'}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-3">
                <div className="aspect-[4/3] w-full rounded-xl overflow-hidden border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-slate-900/40 flex flex-col items-center justify-center">
                  {productImageUrl ? (
                    <img src={productImageUrl} alt={cleanTitle} className="w-full h-full object-contain bg-white" />
                  ) : (
                    <div className="p-4 text-center space-y-1.5">
                      <ImageIcon className="w-7 h-7 mx-auto text-slate-300" />
                      <span className="text-xs font-medium text-slate-500 block">No cloud image preview</span>
                      <span className="text-[11px] text-slate-400 block break-all">{auditData?.image_names?.[0] || 'Local scan'}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-9 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 text-xs">
                {[
                  { label: 'Product Name', value: cleanTitle },
                  { label: 'Brand', value: isMeaningfulValue(brand) ? brand : 'Not detected' },
                  { label: 'Product Category', value: isMeaningfulValue(category) ? category : 'Not detected' },
                  { label: 'Manufacturer', value: isMeaningfulValue(manufacturer) ? manufacturer : 'Not detected' },
                  { label: 'Net Weight', value: isMeaningfulValue(netQuantity) ? netQuantity : 'Not detected' },
                  { label: 'FSSAI License', value: isMeaningfulValue(fssaiLic) ? fssaiLic : 'Not detected', mono: true },
                  { label: 'Barcode', value: isMeaningfulValue(barcodeVal) ? barcodeVal : 'Not detected', mono: true, icon: ScanBarcode },
                  { label: 'Manufacturing Date', value: isMeaningfulValue(mfgDate) ? mfgDate : 'Not detected' },
                  { label: 'Expiry / Best Before', value: isMeaningfulValue(expiryDate) ? expiryDate : 'Not detected' },
                  { label: 'Batch Number', value: isMeaningfulValue(batchNo) ? batchNo : 'Not detected', mono: true },
                  { label: 'Vegetarian / Non-Veg', value: vegDetected ? 'Vegetarian (Green Circle)' : nonVegDetected ? 'Non-Vegetarian (Brown Triangle)' : 'Not detected' },
                ].map((item) => (
                  <div key={item.label} className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] min-w-0">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 block">{item.label}</span>
                    <div className={`mt-1 font-semibold text-[#0C2340] dark:text-white break-words flex items-center gap-1.5 ${item.mono ? 'font-mono text-xs' : 'text-sm'}`}>
                      {item.icon && <item.icon className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                      <span className="break-words">{item.value}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="font-bold text-[#0C2340] dark:text-white mr-1">Result Legend:</span>
              <span className={`px-2 py-0.5 rounded-full border font-bold ${BADGE_CLASS.green}`}>GREEN – Compliant / Valid</span>
              <span className={`px-2 py-0.5 rounded-full border font-bold ${BADGE_CLASS.yellow}`}>YELLOW – Needs review / Unverified</span>
              <span className={`px-2 py-0.5 rounded-full border font-bold ${BADGE_CLASS.red}`}>RED – Verified violation / Invalid value</span>
              <span className={`px-2 py-0.5 rounded-full border font-bold ${BADGE_CLASS.grey}`}>GREY – Not applicable / Not detected</span>
            </div>
          </div>

          {/* 4 Inspection Summary Cards (moved here directly below Product Information) */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {(() => {
              const fssaiPct = fssaiFindings.length > 0 ? Math.round((fssaiPassCount / fssaiFindings.length) * 100) : null;
              const fTone = fssaiViolationsCount > 0 ? 'red' : fssaiReviewCount > 0 ? 'yellow' : 'green';
              const fLabel = fssaiViolationsCount > 0 ? 'Violation Flagged' : fssaiReviewCount > 0 ? 'Needs Review' : 'Compliant';
              const ns = nutritionValidation.summary;
              const nTone = ns.declaredTotal === 0 ? 'grey' : ns.invalid > 0 ? 'red' : ns.review > 0 ? 'yellow' : 'green';
              const oTone = ocrPct === null ? 'grey' : ocrPct >= 85 ? 'green' : ocrPct >= 65 ? 'yellow' : 'red';
              const oStatus = auditData?.ocr_metadata?.extraction_status === 'complete' ? 'Complete' : ocrPct !== null ? 'Partial' : 'Not Detected';
              const pTone = pkgMissingCount === 0 ? 'green' : pkgPresentCount >= 6 ? 'yellow' : 'red';
              const servingSize = auditData?.parsed_label?.nutrition_facts?.serving_basis || auditData?.structured_inspection?.nutrition_table?.['Serving Size'] || null;

              return (
                <>
                  <div className="app-card p-4 bg-white dark:bg-[#0C2340] space-y-1.5 border-t-4 border-t-[#0C2340]">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">FSSAI Compliance</span>
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-2xl font-black font-mono text-[#0C2340] dark:text-white">
                        {fssaiPct !== null ? `${fssaiPct}%` : '—'}
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${BADGE_CLASS[fTone]}`}>
                        {renderBadgeIcon(fTone)}
                        <span>{fLabel}</span>
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {fssaiPassCount} declared • {fssaiReviewCount} review • {fssaiViolationsCount} violation(s)
                    </p>
                  </div>

                  <div className="app-card p-4 bg-white dark:bg-[#0C2340] space-y-1.5 border-t-4 border-t-emerald-600">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Nutrition Validation</span>
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-lg font-black text-[#0C2340] dark:text-white">
                        {ns.declaredTotal > 0 ? `${ns.valid} Valid` : 'Not Detected'}
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${BADGE_CLASS[nTone]}`}>
                        {ns.declaredTotal === 0 ? 'Missing' : ns.invalid > 0 ? `${ns.invalid} Invalid` : ns.review > 0 ? `${ns.review} Suspicious` : 'All Valid'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {servingSize ? `Serving basis: ${servingSize}` : `${ns.missing} nutrient(s) not detected`}
                    </p>
                  </div>

                  <div className="app-card p-4 bg-white dark:bg-[#0C2340] space-y-1.5 border-t-4 border-t-blue-600">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">OCR Accuracy</span>
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-2xl font-black font-mono text-[#0C2340] dark:text-white">
                        {ocrPct !== null ? `${ocrPct}%` : '—'}
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${BADGE_CLASS[oTone]}`}>
                        {oStatus}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {ocrCandidates.length} flagged line(s) for manual check
                    </p>
                  </div>

                  <div className="app-card p-4 bg-white dark:bg-[#0C2340] space-y-1.5 border-t-4 border-t-emerald-500">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Packaging Declarations</span>
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-lg font-black text-[#0C2340] dark:text-white">
                        {pkgMissingCount === 0 ? 'All Found' : `${pkgMissingCount} Missing`}
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${BADGE_CLASS[pTone]}`}>
                        {pkgPresentCount}/{packagingChecklist.length}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Standard declarations checked on label
                    </p>
                  </div>
                </>
              );
            })()}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: FSSAI RULES (Short Visual 5-Category Comparison)           */}
      {/* ================================================================= */}
      {currentTab === 'fssai-rules' && (
        <FssaiRulesVisual
          auditData={auditData}
          nutritionValidation={nutritionValidation}
          ingredientRows={ingredientRows}
          packagingChecklist={packagingChecklist}
          fssaiLic={fssaiLic}
          vegDetected={vegDetected}
          nonVegDetected={nonVegDetected}
          netQuantity={netQuantity}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 3: NUTRITION (10 Standard Nutrients + Validation Separation)  */}
      {/* ================================================================= */}
      {currentTab === 'nutrition' && (
        <div className="app-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 dark:border-white/[0.08] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#0C2340] dark:text-white flex items-center gap-2">
                <Scale className="w-5 h-5 text-emerald-600" />
                <span>Nutrition Comparison Table</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Checks mathematical consistency and OCR accuracy separately from legal FSSAI rules.
                {isMeaningfulValue(netQuantity) ? ` Product weight: ${netQuantity}.` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
              <span className={`px-2 py-0.5 rounded-full border ${BADGE_CLASS.green}`}>{nutritionValidation.summary.valid} Valid</span>
              <span className={`px-2 py-0.5 rounded-full border ${BADGE_CLASS.yellow}`}>{nutritionValidation.summary.review} Review</span>
              <span className={`px-2 py-0.5 rounded-full border ${BADGE_CLASS.red}`}>{nutritionValidation.summary.invalid} Invalid</span>
              <span className={`px-2 py-0.5 rounded-full border ${BADGE_CLASS.grey}`}>{nutritionValidation.summary.missing} Not detected</span>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] text-xs text-slate-700 dark:text-slate-300">
            <strong>Important:</strong> An <strong>INVALID VALUE</strong> means a number is mathematically impossible on the stated basis (e.g., 120 g of sugar per 100 g). It does <strong>not</strong> mean we invented a legal FSSAI maximum limit.
          </div>

          {nutritionValidation.crossWarnings.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-300 space-y-1">
              {nutritionValidation.crossWarnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.08]">
            <table className="w-full min-w-[740px] text-left text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-white/[0.05] text-[#0C2340] dark:text-slate-200 font-bold border-b border-slate-200 dark:border-white/[0.08]">
                <tr>
                  <th className="py-3 px-3 w-8"></th>
                  <th className="py-3 px-3">Nutrient</th>
                  <th className="py-3 px-3">Product Declared Value</th>
                  <th className="py-3 px-3">Unit</th>
                  <th className="py-3 px-3">Applicable Validation</th>
                  <th className="py-3 px-3">Result</th>
                  <th className="py-3 px-3">Simple Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                {nutritionValidation.rows.map((row) => {
                  const isOpen = Boolean(expandedNutrients[row.id]);
                  return (
                    <React.Fragment key={row.id}>
                      <tr
                        onClick={() => setExpandedNutrients((p) => ({ ...p, [row.id]: !p[row.id] }))}
                        className={`cursor-pointer transition-colors ${ROW_TINT[row.status]}`}
                      >
                        <td className="py-3 px-3 text-slate-400">
                          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </td>
                        <td className="py-3 px-3 font-semibold text-[#0C2340] dark:text-white">{row.nutrient}</td>
                        <td className="py-3 px-3 font-mono font-bold text-[#0C2340] dark:text-white">{row.extractedValue}</td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{row.unit}</td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{row.validationType}</td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${BADGE_CLASS[row.status]}`}>
                            {renderBadgeIcon(row.status)}
                            <span>{row.resultLabel}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300 max-w-xs break-words">{row.explanation}</td>
                      </tr>

                      {isOpen && (
                        <tr className="bg-slate-50 dark:bg-white/[0.02]">
                          <td colSpan={7} className="p-4 text-xs space-y-1.5">
                            <div className="font-bold text-[#0C2340] dark:text-white">
                              Validation Details ({row.basis})
                            </div>
                            <ul className="list-disc list-inside text-slate-700 dark:text-slate-300 space-y-0.5">
                              {row.checks.map((c, idx) => <li key={idx}>{c}</li>)}
                            </ul>
                            {row.suggestedFix && (
                              <p className="text-emerald-700 dark:text-emerald-300 font-medium pt-1">
                                Unverified OCR fix suggestion: <span className="font-mono font-bold">{row.suggestedFix}</span> — confirm against the photo in the <strong>OCR Verification</strong> tab.
                              </p>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: INGREDIENTS & ADDITIVES                                    */}
      {/* ================================================================= */}
      {currentTab === 'ingredients' && (
        <div className="app-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-white/[0.08] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#0C2340] dark:text-white flex items-center gap-2">
                <FlaskConical className="w-5 h-5 text-emerald-600" />
                <span>Ingredients & Food Additives</span>
              </h2>
              <p className="text-xs text-slate-500">Unverified ingredients and additive limits are clearly labelled.</p>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${BADGE_CLASS.grey}`}>
              {ingredientRows.length} Extracted
            </span>
          </div>

          {ingredientRows.length > 0 ? (
            <div className="w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.08]">
              <table className="w-full min-w-[780px] text-left text-xs border-collapse">
                <thead className="bg-slate-100 dark:bg-white/[0.05] text-[#0C2340] dark:text-slate-200 font-bold border-b border-slate-200 dark:border-white/[0.08]">
                  <tr>
                    <th className="py-3 px-3">Ingredient</th>
                    <th className="py-3 px-3">INS Code</th>
                    <th className="py-3 px-3">Purpose</th>
                    <th className="py-3 px-3">FSSAI Permission / Status</th>
                    <th className="py-3 px-3">Category Applicability</th>
                    <th className="py-3 px-3">Simple Explanation & Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {ingredientRows.map((item) => (
                    <tr key={item.id} className={ROW_TINT[item.status]}>
                      <td className="py-3 px-3 font-semibold text-[#0C2340] dark:text-white max-w-[160px] break-words">
                        {item.name}
                        {item.isUnverified && (
                          <span className="block text-[10px] text-amber-700 font-bold mt-0.5">Unverified</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                        {item.insCode || '—'}
                      </td>
                      <td className="py-3 px-3 text-slate-700 dark:text-slate-300 capitalize">{item.purpose}</td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${BADGE_CLASS[item.status]}`}>
                          {item.permission}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{item.categoryApplicability}</td>
                      <td className="py-3 px-3 text-slate-700 dark:text-slate-300 max-w-xs break-words space-y-1">
                        <p>{item.explanation}</p>
                        <span className="block text-[10px] font-mono text-slate-500">{item.source}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-8 text-center rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-dashed border-slate-200 dark:border-white/[0.1] text-xs text-slate-500">
              No ingredients were extracted from the uploaded image(s). Upload a clear photo of the ingredients list.
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB: SUGAR & SWEETENER CLAIMS VERIFICATION                        */}
      {/* ================================================================= */}
      {currentTab === 'claims-verification' && (
        <SugarClaimsVerification auditData={auditData} netQuantity={netQuantity} />
      )}

      {/* ================================================================= */}
      {/* TAB 5: PACKAGING (12-Item Checklist)                              */}
      {/* ================================================================= */}
      {currentTab === 'packaging' && (
        <div className="app-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-white/[0.08] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#0C2340] dark:text-white flex items-center gap-2">
                <PackageCheck className="w-5 h-5 text-emerald-600" />
                <span>Packaging Compliance Checklist</span>
              </h2>
              <p className="text-xs text-slate-500">12 standard label declarations checked against your uploaded packaging photo(s).</p>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${BADGE_CLASS.green}`}>
              {pkgPresentCount} / {packagingChecklist.length} Detected
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {packagingChecklist.map((item) => (
              <div key={item.id} className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-[#0C2340] dark:text-white">{item.label}</span>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${BADGE_CLASS[item.status]}`}>
                    {renderBadgeIcon(item.status)}
                    <span>{item.status === 'green' ? 'Found' : item.status === 'red' ? 'Invalid' : item.status === 'yellow' ? 'Review' : 'Not detected'}</span>
                  </span>
                </div>
                <div className="text-xs font-medium text-[#0C2340] dark:text-slate-200 break-words">
                  {item.detected || 'Not detected'}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">{item.explanation}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 6: HEALTH RISKS (Ingredients + Medical Disease Illustrations) */}
      {/* ================================================================= */}
      {currentTab === 'health' && (
        <HealthInsightsPanel
          ingredientRows={ingredientRows}
          nutritionValidation={nutritionValidation}
          healthObs={healthObs}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 7: OCR VERIFICATION (Simplified Categorized Dashboard)        */}
      {/* ================================================================= */}
      {currentTab === 'ocr-verification' && (
        <OcrVerificationDashboard
          auditData={auditData}
          cleanTitle={cleanTitle}
          brand={brand}
          manufacturer={manufacturer}
          category={category}
          netQuantity={netQuantity}
          fssaiLic={fssaiLic}
          barcodeVal={barcodeVal}
          mfgDate={mfgDate}
          expiryDate={expiryDate}
          batchNo={batchNo}
          vegDetected={vegDetected}
          nonVegDetected={nonVegDetected}
          nutritionValidation={nutritionValidation}
          ingredientRows={ingredientRows}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 8: AUDIT SUMMARY (Exports, PDF, Print, Audio, Complaint)      */}
      {/* ================================================================= */}
      {currentTab === 'audit-summary' && (
        <div className="space-y-4">
          <div className="app-card p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-[#0C2340] dark:text-white">Export Dossier & Reports</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <button type="button" onClick={onDownloadPdf} disabled={downloadingPdf} className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-left space-y-1 cursor-pointer transition-colors disabled:opacity-60">
                <Download className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                <span className="font-bold text-[#0C2340] dark:text-white text-xs block">{downloadingPdf ? 'Generating…' : 'Official PDF Report'}</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-300 block">ReportLab document</span>
              </button>
              <button type="button" onClick={onPrint} className="p-4 rounded-xl border border-slate-300 dark:border-white/[0.15] bg-slate-50 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.1] text-left space-y-1 cursor-pointer transition-colors">
                <Printer className="w-5 h-5 text-[#0C2340] dark:text-emerald-400" />
                <span className="font-bold text-[#0C2340] dark:text-white text-xs block">Print Report</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-300 block">Clean print layout</span>
              </button>
              <button type="button" onClick={onDownloadJson} className="p-4 rounded-xl border border-slate-200 dark:border-white/[0.12] bg-slate-50 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.1] text-left space-y-1 cursor-pointer transition-colors">
                <FileJson className="w-5 h-5 text-[#0C2340] dark:text-emerald-400" />
                <span className="font-bold text-[#0C2340] dark:text-white text-xs block">Export JSON</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-300 block">Structured data</span>
              </button>
              <button type="button" onClick={onDownloadCsv} className="p-4 rounded-xl border border-slate-200 dark:border-white/[0.12] bg-slate-50 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.1] text-left space-y-1 cursor-pointer transition-colors">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                <span className="font-bold text-[#0C2340] dark:text-white text-xs block">Export CSV</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-300 block">Spreadsheet table</span>
              </button>
              <button type="button" onClick={onDownloadTxt} className="p-4 rounded-xl border border-slate-200 dark:border-white/[0.12] bg-slate-50 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.1] text-left space-y-1 cursor-pointer transition-colors">
                <FileText className="w-5 h-5 text-[#0C2340] dark:text-emerald-400" />
                <span className="font-bold text-[#0C2340] dark:text-white text-xs block">Export TXT</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-300 block">Plain text summary</span>
              </button>
            </div>
          </div>

          {/* Multilingual Audio Summary */}
          <div className="app-card p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center ${isSpeaking ? 'bg-emerald-600 text-white animate-pulse' : 'bg-emerald-50 text-emerald-700'}`}>
                  <Volume2 className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-[#0C2340] dark:text-white">Audio Summary ({currentLangObj.native})</div>
                  <div className="text-[11px] text-slate-500">Listen in plain language</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {!isSpeaking ? (
                  <button type="button" onClick={() => speakAudit(auditData, summaryLang)} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs inline-flex items-center gap-1 cursor-pointer">
                    <Play className="w-3 h-3 fill-current" /> Play
                  </button>
                ) : (
                  <>
                    <button type="button" onClick={isPaused ? resumeAudio : pauseAudio} className="px-3 py-1.5 bg-amber-600 text-white font-bold rounded-lg text-xs inline-flex items-center gap-1 cursor-pointer">
                      <Pause className="w-3 h-3" /> {isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <button type="button" onClick={stopAudio} className="px-3 py-1.5 bg-slate-200 hover:bg-rose-600 hover:text-white rounded-lg text-xs font-bold cursor-pointer">
                      <Square className="w-3 h-3 fill-current" />
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-emerald-600 mr-1" />
              {SUPPORTED_LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => setSummaryLang(l.code)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                    summaryLang === l.code ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {l.native}
                </button>
              ))}
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-xs leading-relaxed whitespace-pre-line text-[#0C2340] dark:text-slate-100">
              {generateLocalizedSummaryText(auditData, summaryLang)}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onNavigateToComplaints}
                className="px-4 py-2.5 rounded-xl bg-[#0C2340] hover:bg-[#15325B] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <span>File Official Complaint</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
