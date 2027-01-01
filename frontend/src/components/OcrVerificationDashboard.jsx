import React, { useMemo, useState, useEffect } from 'react';
import {
  CheckCircle2, AlertTriangle, XCircle, Search, Edit3, Check,
  ChevronDown, ChevronRight, Image as ImageIcon, X, Save,
  Copy, ShieldCheck, Info
} from 'lucide-react';
import { isMeaningfulValue } from '../lib/nutritionValidator';
import { saveOcrCorrection } from '../lib/api';

const CONF_META = (conf) => {
  if (typeof conf !== 'number' || !Number.isFinite(conf)) {
    return { pct: null, bar: 'bg-slate-300', label: 'Not recorded', text: 'text-slate-500' };
  }
  const pct = Math.max(0, Math.min(100, Math.round(conf <= 1 ? conf * 100 : conf)));
  if (pct >= 90) return { pct, bar: 'bg-emerald-500', label: 'High confidence', text: 'text-emerald-700' };
  if (pct >= 70) return { pct, bar: 'bg-amber-500', label: 'Review recommended', text: 'text-amber-700' };
  return { pct, bar: 'bg-rose-500', label: 'Manual verification required', text: 'text-rose-700' };
};

const STATUS_BADGE = {
  verified: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  corrected: 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/40',
  review: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  incorrect: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
};

const STATUS_LABEL = {
  verified: 'Verified',
  corrected: 'Corrected',
  review: 'Needs Review',
  incorrect: 'Incorrect',
};

function normKey(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function findMatchingOcrLine(text, ocrLines = []) {
  const target = normKey(text);
  if (!target || target.length < 2) return null;
  let best = null;
  for (const ln of ocrLines) {
    const lk = normKey(ln?.text);
    if (!lk) continue;
    if (lk === target || lk.includes(target) || target.includes(lk)) {
      if (!best || (ln.bbox && !best.bbox)) best = ln;
    }
  }
  return best;
}

export default function OcrVerificationDashboard({
  auditData,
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
  nutritionValidation,
  ingredientRows = [],
}) {
  const scanId = auditData?.scan_id || auditData?.audit_id || null;
  const isUuidScan = typeof scanId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scanId);
  const storageKey = `labellens_ocr_verify_v2_${scanId || cleanTitle}`;

  const [records, setRecords] = useState({}); // id -> { action: 'verified'|'corrected', corrected_value, note, verified_at }
  const [completed, setCompleted] = useState(false);
  const [filter, setFilter] = useState('all'); // 'all' | 'review' | 'verified' | 'corrected'
  const [search, setSearch] = useState('');
  const [openGroups, setOpenGroups] = useState({
    product: true,
    ingredients: true,
    nutrition: true,
    license: true,
    packaging: false,
    other: false,
  });
  const [showImage, setShowImage] = useState(false);
  const [selectedPanel, setSelectedPanel] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [imgDims, setImgDims] = useState({ w: 0, h: 0 });
  const [modalItem, setModalItem] = useState(null);
  const [draftText, setDraftText] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null); // { tone, text }
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);

  // Hydrate persisted verifications/corrections from Supabase payload + localStorage fallback
  useEffect(() => {
    const map = {};
    const fromAudit = Array.isArray(auditData?.ocr_corrections) ? auditData.ocr_corrections : [];
    for (const c of fromAudit) {
      if (!c?.id) continue;
      map[c.id] = {
        action: c.action === 'verified' ? 'verified' : 'corrected',
        corrected_value: c.corrected_value ?? c.original_value ?? '',
        note: c.note || '',
        verified_at: c.verified_at,
      };
    }
    try {
      const localRaw = localStorage.getItem(storageKey);
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        Object.entries(parsed?.records || {}).forEach(([k, v]) => {
          if (!map[k]) map[k] = v;
        });
        if (parsed?.completed) setCompleted(true);
      }
    } catch {}
    if (auditData?.ocr_verification_completed) setCompleted(true);
    setRecords(map);
  }, [auditData?.scan_id, auditData?.ocr_corrections, storageKey]);

  const persistLocal = (nextRecords, nextCompleted = completed) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ records: nextRecords, completed: nextCompleted }));
    } catch {}
  };

  // Real packaging image URLs (never fake previews)
  const imageUrls = useMemo(() => {
    const arr = Array.isArray(auditData?.image_signed_urls) ? auditData.image_signed_urls.filter(Boolean) : [];
    if (arr.length > 0) return arr;
    return auditData?.image_signed_url ? [auditData.image_signed_url] : [];
  }, [auditData?.image_signed_urls, auditData?.image_signed_url]);

  const panelNames = auditData?.image_names || [];
  const panelMetaList = auditData?.ocr_metadata?.panels || [];
  const ocrLines = Array.isArray(auditData?.ocr_metadata?.lines) ? auditData.ocr_metadata.lines : [];
  const lowConfLines = Array.isArray(auditData?.ocr_metadata?.low_confidence_lines) ? auditData.ocr_metadata.low_confidence_lines : [];
  const avgConf = typeof auditData?.ocr_metadata?.average_confidence === 'number'
    ? (auditData.ocr_metadata.average_confidence <= 1
      ? Math.round(auditData.ocr_metadata.average_confidence * 100)
      : Math.round(auditData.ocr_metadata.average_confidence))
    : null;

  // Build deduplicated, categorized OCR items strictly from actual extracted data
  const allItems = useMemo(() => {
    const items = [];
    const seenTexts = new Set();

    const pushItem = ({ id, group, label, originalText, suggested = '', conf = null, isInvalid = false, unit = '', bbox = null, panel = 1, fileRef = '' }) => {
      const text = String(originalText || '').trim();
      if (!text || !isMeaningfulValue(text)) return;
      const matchedLine = bbox ? null : findMatchingOcrLine(text, [...ocrLines, ...lowConfLines]);
      const finalConf = conf ?? matchedLine?.confidence ?? avgConf;
      const finalBbox = bbox || matchedLine?.bbox || null;
      const finalPanel = matchedLine?.panel || panel || 1;
      const finalFile = fileRef || matchedLine?.filename || panelNames[finalPanel - 1] || panelNames[0] || '';

      items.push({
        id,
        group,
        label,
        originalText: text,
        suggested: suggested && suggested !== text ? suggested : '',
        confidence: typeof finalConf === 'number' ? finalConf : null,
        isInvalid,
        unit,
        bbox: finalBbox,
        panel: finalPanel,
        fileRef: finalFile,
      });
      seenTexts.add(normKey(text));
    };

    // 1. Product Information
    pushItem({ id: 'prod_name', group: 'product', label: 'Product Name', originalText: cleanTitle });
    if (isMeaningfulValue(brand)) pushItem({ id: 'prod_brand', group: 'product', label: 'Brand', originalText: brand });
    if (isMeaningfulValue(manufacturer) && normKey(manufacturer) !== normKey(brand)) {
      pushItem({ id: 'prod_mfg', group: 'product', label: 'Manufacturer', originalText: manufacturer });
    }
    if (isMeaningfulValue(category)) pushItem({ id: 'prod_cat', group: 'product', label: 'Category', originalText: category });
    if (isMeaningfulValue(netQuantity)) pushItem({ id: 'prod_qty', group: 'product', label: 'Net Quantity', originalText: netQuantity });

    // 2. Ingredients (deduplicated)
    const seenIng = new Set();
    ingredientRows.forEach((row, idx) => {
      const nk = normKey(row?.name);
      if (!nk || seenIng.has(nk)) return;
      seenIng.add(nk);
      pushItem({ id: `ing_${idx}_${nk.slice(0, 14)}`, group: 'ingredients', label: row.insCode ? `Additive (${row.insCode})` : 'Ingredient', originalText: row.name });
    });

    // 3. Nutrition Information (only detected rows — clean comparison table)
    (nutritionValidation?.rows || [])
      .filter((r) => r.present)
      .forEach((r) => {
        pushItem({
          id: `nutr_${r.id}`,
          group: 'nutrition',
          label: r.nutrient,
          originalText: r.extractedValue,
          suggested: r.suggestedFix || '',
          unit: r.rawUnit || r.unit || '',
          isInvalid: r.status === 'red',
        });
      });

    // 4. FSSAI License & Barcode
    if (isMeaningfulValue(fssaiLic)) {
      const digits = String(fssaiLic).replace(/\D/g, '');
      pushItem({
        id: 'lic_fssai',
        group: 'license',
        label: 'FSSAI License',
        originalText: fssaiLic,
        suggested: digits.length === 14 && digits !== fssaiLic.replace(/\s/g, '') ? digits : '',
        isInvalid: digits.length !== 14,
      });
    }
    if (isMeaningfulValue(barcodeVal)) {
      pushItem({ id: 'lic_barcode', group: 'license', label: 'Barcode / GTIN', originalText: barcodeVal });
    }

    // 5. Packaging Declarations
    if (vegDetected || nonVegDetected) {
      pushItem({
        id: 'pkg_veg',
        group: 'packaging',
        label: 'Veg / Non-Veg Symbol',
        originalText: vegDetected ? 'Vegetarian (Green Circle)' : 'Non-Vegetarian (Brown Triangle)',
      });
    }
    if (isMeaningfulValue(mfgDate)) pushItem({ id: 'pkg_mfg', group: 'packaging', label: 'Manufacturing Date', originalText: mfgDate });
    if (isMeaningfulValue(expiryDate)) pushItem({ id: 'pkg_exp', group: 'packaging', label: 'Expiry / Best Before', originalText: expiryDate });
    if (isMeaningfulValue(batchNo)) pushItem({ id: 'pkg_batch', group: 'packaging', label: 'Batch Number', originalText: batchNo });

    // 6. Other Extracted Text (low-confidence lines NOT already covered above — zero duplicates!)
    const candidateOther = lowConfLines.length > 0 ? lowConfLines : ocrLines.filter((l) => (l.confidence ?? 100) < 90);
    candidateOther.slice(0, 25).forEach((ln, idx) => {
      const nk = normKey(ln?.text);
      if (!nk || nk.length < 3 || seenTexts.has(nk)) return;
      // Avoid duplicating if already contained in an ingredient or product field
      if ([...seenTexts].some((s) => s.length >= 6 && (s.includes(nk) || nk.includes(s)))) return;
      pushItem({
        id: `other_${idx}_${nk.slice(0, 14)}`,
        group: 'other',
        label: `Panel ${ln.panel || 1}`,
        originalText: ln.text,
        conf: typeof ln.confidence === 'number' ? ln.confidence : null,
        bbox: ln.bbox || null,
        panel: ln.panel || 1,
        fileRef: ln.filename || '',
      });
    });

    return items;
  }, [cleanTitle, brand, manufacturer, category, netQuantity, fssaiLic, barcodeVal, mfgDate, expiryDate, batchNo, vegDetected, nonVegDetected, ingredientRows, nutritionValidation, ocrLines, lowConfLines, avgConf, panelNames]);

  // Compute effective status for each item
  const enrichedItems = useMemo(() => {
    return allItems.map((it) => {
      const rec = records[it.id];
      let status = 'review';
      if (rec?.action === 'corrected') {
        status = 'corrected';
      } else if (rec?.action === 'verified') {
        status = 'verified';
      } else if (it.isInvalid) {
        status = 'incorrect';
      } else if (typeof it.confidence === 'number' && it.confidence >= 90 && !it.suggested) {
        status = 'verified';
      }
      return {
        ...it,
        status,
        savedValue: rec?.corrected_value || '',
        savedNote: rec?.note || '',
      };
    });
  }, [allItems, records]);

  // Dynamic Summary Counts
  const totalCount = enrichedItems.length;
  const verifiedCount = enrichedItems.filter((i) => i.status === 'verified').length;
  const correctedCount = enrichedItems.filter((i) => i.status === 'corrected').length;
  const needsReviewCount = enrichedItems.filter((i) => i.status === 'review' || i.status === 'incorrect').length;

  // Filtered view
  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedItems.filter((it) => {
      if (filter === 'review' && !(it.status === 'review' || it.status === 'incorrect')) return false;
      if (filter === 'verified' && it.status !== 'verified') return false;
      if (filter === 'corrected' && it.status !== 'corrected') return false;
      if (q) {
        const hay = `${it.label} ${it.originalText} ${it.suggested} ${it.savedValue}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedItems, filter, search]);

  const groups = [
    { id: 'product', title: '1. Product Information' },
    { id: 'ingredients', title: '2. Ingredients' },
    { id: 'nutrition', title: '3. Nutrition Information' },
    { id: 'license', title: '4. FSSAI License & Barcode' },
    { id: 'packaging', title: '5. Packaging Declarations' },
    { id: 'other', title: '6. Other Extracted Text' },
  ];

  // Actions: Verify & Edit/Correct (persisted separately — raw OCR never overwritten)
  const handleVerify = async (item) => {
    const nextRec = { action: 'verified', corrected_value: item.originalText, note: '', verified_at: new Date().toISOString() };
    const nextRecords = { ...records, [item.id]: nextRec };
    setRecords(nextRecords);
    setCompleted(false);
    persistLocal(nextRecords, false);
    setToast({ tone: 'green', text: `"${item.label}" marked as verified.` });

    if (isUuidScan) {
      try {
        await saveOcrCorrection(scanId, {
          id: item.id,
          field: item.label,
          original_value: item.originalText,
          corrected_value: item.originalText,
          action: 'verified',
          ocr_confidence: item.confidence,
          image_reference: item.fileRef,
        });
      } catch {
        setToast({ tone: 'amber', text: `"${item.label}" verified locally (unable to sync online right now).` });
      }
    }
  };

  const openEditModal = (item) => {
    setModalItem(item);
    setDraftText(item.savedValue || item.suggested || item.originalText);
    setDraftNote(item.savedNote || '');
  };

  const handleSaveEdit = async () => {
    if (!modalItem) return;
    const trimmed = draftText.trim();
    if (!trimmed) {
      setToast({ tone: 'red', text: 'Please enter the corrected text.' });
      return;
    }
    setSaving(true);
    const nextRec = { action: 'corrected', corrected_value: trimmed, note: draftNote.trim(), verified_at: new Date().toISOString() };
    const nextRecords = { ...records, [modalItem.id]: nextRec };
    setRecords(nextRecords);
    setCompleted(false);
    persistLocal(nextRecords, false);

    if (isUuidScan) {
      try {
        await saveOcrCorrection(scanId, {
          id: modalItem.id,
          field: modalItem.label,
          original_value: modalItem.originalText,
          corrected_value: trimmed,
          action: 'corrected',
          ocr_confidence: modalItem.confidence,
          image_reference: modalItem.fileRef,
          note: draftNote.trim(),
        });
        setToast({ tone: 'green', text: `Saved correction for "${modalItem.label}". Original OCR text stays unchanged.` });
      } catch {
        setToast({ tone: 'amber', text: `Saved correction locally for "${modalItem.label}".` });
      }
    } else {
      setToast({ tone: 'green', text: `Saved correction for "${modalItem.label}". Original OCR text stays unchanged.` });
    }
    setSaving(false);
    setModalItem(null);
  };

  const handleCompleteVerification = async () => {
    if (needsReviewCount > 0) return;
    setCompleted(true);
    persistLocal(records, true);
    setToast({ tone: 'green', text: 'OCR verification completed successfully.' });
    if (isUuidScan) {
      try {
        await saveOcrCorrection(scanId, {
          id: 'verification_completed_marker',
          field: 'OCR Verification Status',
          original_value: 'Completed',
          corrected_value: 'Completed',
          action: 'verified',
          verification_completed: true,
        });
      } catch {}
    }
  };

  const selectedItem = enrichedItems.find((i) => i.id === selectedItemId) || null;
  const activeImgUrl = imageUrls[selectedPanel - 1] || imageUrls[0] || null;
  const panelMeta = panelMetaList.find((p) => p.panel === selectedPanel)?.image_meta || null;

  // Compute CSS percentage highlight box if real bbox exists on the active panel
  const highlightStyle = useMemo(() => {
    if (!selectedItem?.bbox || selectedItem.panel !== selectedPanel) return null;
    const [x1, y1, x2, y2] = selectedItem.bbox;
    const refW = panelMeta?.width || imgDims.w;
    const refH = panelMeta?.height || imgDims.h;
    if (!refW || !refH || x2 <= x1 || y2 <= y1) return null;
    return {
      left: `${Math.max(0, Math.min(98, (x1 / refW) * 100))}%`,
      top: `${Math.max(0, Math.min(98, (y1 / refH) * 100))}%`,
      width: `${Math.max(2, Math.min(100, ((x2 - x1) / refW) * 100))}%`,
      height: `${Math.max(2, Math.min(100, ((y2 - y1) / refH) * 100))}%`,
    };
  }, [selectedItem, selectedPanel, panelMeta, imgDims]);

  const copyRaw = () => {
    navigator.clipboard.writeText(auditData?.raw_ocr_text || '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-4 w-full min-w-0">
      {/* 1. Simple 4-Card Overview Dashboard */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Total Extracted Items', value: totalCount, color: 'text-[#0C2340] dark:text-white', border: 'border-l-[#0C2340] dark:border-l-blue-400' },
          { label: 'Verified Items', value: verifiedCount, color: 'text-emerald-700 dark:text-emerald-400', border: 'border-l-emerald-500' },
          { label: 'Needs Review', value: needsReviewCount, color: 'text-amber-700 dark:text-amber-400', border: 'border-l-amber-500' },
          { label: 'Corrected Items', value: correctedCount, color: 'text-emerald-800 dark:text-emerald-300', border: 'border-l-emerald-600' },
        ].map((c) => (
          <div key={c.label} className={`app-card p-4 bg-white dark:bg-[#0C2340] border-l-4 ${c.border}`}>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-300 block">{c.label}</span>
            <span className={`text-2xl font-black font-mono mt-0.5 block ${c.color}`}>{c.value}</span>
          </div>
        ))}
      </div>

      {/* Confidence Note & Toast */}
      <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-2">
        <Info className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        <span>Confidence reflects how clearly text was read — not whether the printed fact is wrong. Original OCR text is always preserved.</span>
      </div>

      {toast && (
        <div className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
          toast.tone === 'green' ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : toast.tone === 'red' ? 'bg-rose-50 border-rose-200 text-rose-800'
          : 'bg-amber-50 border-amber-200 text-amber-800'
        }`}>
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* 2. Search, Filter Pills & Expandable Image Preview Toggle */}
      <div className="app-card p-3.5 bg-white dark:bg-[#0C2340] flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: `All (${totalCount})` },
            { id: 'review', label: `Needs Review (${needsReviewCount})` },
            { id: 'verified', label: `Verified (${verifiedCount})` },
            { id: 'corrected', label: `Corrected (${correctedCount})` },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                filter === f.id
                  ? 'bg-[#0C2340] text-white dark:bg-emerald-600'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/[0.06] dark:text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search extracted text..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.12] bg-slate-50 dark:bg-slate-900/50 text-xs text-[#0C2340] dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowImage((v) => !v)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-white/[0.15] text-xs font-semibold text-[#0C2340] dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
            <span>{showImage ? 'Hide Image' : 'Packaging Image'}</span>
          </button>
        </div>
      </div>

      {/* 3. Expandable Original Packaging Image Preview (with BBox highlight) */}
      {showImage && (
        <div className="app-card p-4 bg-white dark:bg-[#0C2340] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0C2340] dark:text-white">
              Original Packaging Image{panelNames[selectedPanel - 1] ? ` — ${panelNames[selectedPanel - 1]}` : ''}
            </span>
            {imageUrls.length > 1 && (
              <div className="flex gap-1">
                {imageUrls.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelectedPanel(i + 1)}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                      selectedPanel === i + 1 ? 'bg-[#0C2340] text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    Panel {i + 1}
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeImgUrl ? (
            <div className="relative inline-block max-w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
              <img
                src={activeImgUrl}
                alt={`Original packaging panel ${selectedPanel}`}
                onLoad={(e) => setImgDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                className="max-h-96 w-auto object-contain block"
              />
              {highlightStyle && (
                <div
                  className="absolute border-2 border-amber-500 bg-amber-400/25 rounded pointer-events-none"
                  style={highlightStyle}
                  title={selectedItem?.originalText}
                />
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-4">
              Original packaging image is not stored in cloud preview for this scan.
              {panelNames[0] ? ` Recorded file: ${panelNames[0]}.` : ''}
            </p>
          )}
          {selectedItem && (
            <p className="text-[11px] text-slate-500">
              Selected: <strong className="text-[#0C2340] dark:text-white">{selectedItem.label}</strong>
              {highlightStyle ? ' — region highlighted above.' : ' — click any item to preview (region coordinates available on new scans).'}
            </p>
          )}
        </div>
      )}

      {/* 4. Six Collapsible Categories */}
      <div className="space-y-3">
        {groups.map((grp) => {
          const groupItems = visibleItems.filter((i) => i.group === grp.id);
          const allGroupItems = enrichedItems.filter((i) => i.group === grp.id);
          if (allGroupItems.length === 0) return null;
          if (groupItems.length === 0 && (filter !== 'all' || search.trim())) return null;

          const attentionCount = allGroupItems.filter((i) => i.status === 'review' || i.status === 'incorrect').length;
          const isOpen = Boolean(openGroups[grp.id]);

          return (
            <section key={grp.id} className="app-card bg-white dark:bg-[#0C2340] overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenGroups((p) => ({ ...p, [grp.id]: !p[grp.id] }))}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isOpen ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
                  <h3 className="text-sm font-bold text-[#0C2340] dark:text-white truncate">{grp.title}</h3>
                  <span className="text-[11px] text-slate-400 font-mono">({allGroupItems.length})</span>
                </div>
                {attentionCount > 0 ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                    {attentionCount} need review
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                    All verified
                  </span>
                )}
              </button>

              {isOpen && (
                <div className="p-4 pt-1 border-t border-slate-100 dark:border-white/[0.08]">
                  {/* Special Clean Table for Category 3: Nutrition Information */}
                  {grp.id === 'nutrition' ? (
                    <div className="w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.08]">
                      <table className="w-full min-w-[540px] text-left text-xs border-collapse">
                        <thead className="bg-slate-50 dark:bg-white/[0.04] text-[#0C2340] dark:text-slate-200 font-bold border-b border-slate-200 dark:border-white/[0.08]">
                          <tr>
                            <th className="py-2.5 px-3">Nutrient</th>
                            <th className="py-2.5 px-3">Extracted Value</th>
                            <th className="py-2.5 px-3">Unit</th>
                            <th className="py-2.5 px-3">Status</th>
                            <th className="py-2.5 px-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                          {groupItems.map((it) => {
                            const displayVal = it.status === 'corrected' ? it.savedValue : it.originalText;
                            return (
                              <tr
                                key={it.id}
                                onClick={() => { setSelectedItemId(it.id); if (it.panel) setSelectedPanel(it.panel); }}
                                className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03] ${selectedItemId === it.id ? 'bg-blue-50/40 dark:bg-blue-500/10' : ''}`}
                              >
                                <td className="py-2.5 px-3 font-semibold text-[#0C2340] dark:text-white">{it.label}</td>
                                <td className="py-2.5 px-3 font-mono font-bold text-[#0C2340] dark:text-white">
                                  {displayVal}
                                  {it.status === 'corrected' && (
                                    <span className="block text-[10px] font-normal text-slate-400 line-through">{it.originalText}</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{it.unit || '—'}</td>
                                <td className="py-2.5 px-3">
                                  <span className={`inline-block px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${STATUS_BADGE[it.status]}`}>
                                    {STATUS_LABEL[it.status]}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    onClick={() => handleVerify(it)}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                                  >
                                    Verify
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(it)}
                                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-[#0C2340] border border-slate-300 text-[11px] font-bold cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    /* Simplified Verification Cards */
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                      {groupItems.map((it) => {
                        const conf = CONF_META(it.confidence);
                        const isSelected = selectedItemId === it.id;
                        return (
                          <div
                            key={it.id}
                            onClick={() => { setSelectedItemId(it.id); if (it.panel) setSelectedPanel(it.panel); }}
                            className={`p-3.5 rounded-xl border space-y-2.5 transition-all cursor-pointer ${
                              isSelected
                                ? 'border-blue-400 bg-blue-50/30 dark:bg-blue-500/10'
                                : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/50 dark:bg-white/[0.02] hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{it.label}</span>
                                <span className="text-xs font-mono font-bold text-[#0C2340] dark:text-white break-words block mt-0.5">
                                  {it.originalText}
                                </span>
                              </div>
                              <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border shrink-0 whitespace-nowrap ${STATUS_BADGE[it.status]}`}>
                                {STATUS_LABEL[it.status]}
                              </span>
                            </div>

                            {(it.status === 'corrected' || it.suggested) && (
                              <div className="text-[11px]">
                                <span className="text-slate-500 font-semibold">
                                  {it.status === 'corrected' ? 'Corrected: ' : 'Suggested: '}
                                </span>
                                <span className={`font-mono font-bold ${it.status === 'corrected' ? 'text-emerald-700' : 'text-amber-800'}`}>
                                  {it.status === 'corrected' ? it.savedValue : it.suggested}
                                </span>
                              </div>
                            )}

                            {/* Confidence progress bar */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10.5px]">
                                <span className={`font-semibold ${conf.text}`}>{conf.label}</span>
                                <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                                  {conf.pct !== null ? `${conf.pct}%` : '—'}
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                                <div className={`h-full rounded-full ${conf.bar}`} style={{ width: `${conf.pct ?? 0}%` }} />
                              </div>
                            </div>

                            {/* Simple Verify + Edit & Correct buttons */}
                            <div className="flex items-center gap-2 pt-0.5" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => handleVerify(it)}
                                className="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Verify</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(it)}
                                className="flex-1 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-[#0C2340] border border-slate-300 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Edit & Correct</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}

        {visibleItems.length === 0 && (
          <div className="app-card p-8 text-center text-xs text-slate-500">
            No extracted OCR items match your current filter.
          </div>
        )}
      </div>

      {/* 5. Final Verification Summary & Complete Button */}
      <div className="app-card p-5 bg-white dark:bg-[#0C2340] flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t-4 border-t-[#0C2340] dark:border-t-emerald-500">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
          <span>Total: <strong className="font-mono text-[#0C2340] dark:text-white">{totalCount}</strong></span>
          <span>Verified: <strong className="font-mono text-emerald-700">{verifiedCount}</strong></span>
          <span>Corrected: <strong className="font-mono text-emerald-800">{correctedCount}</strong></span>
          <span>Remaining review: <strong className={`font-mono ${needsReviewCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{needsReviewCount}</strong></span>
        </div>

        <div className="flex flex-col sm:items-end gap-1">
          {completed && needsReviewCount === 0 ? (
            <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>OCR Verification Completed</span>
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={handleCompleteVerification}
                disabled={needsReviewCount > 0 || totalCount === 0}
                className="px-4 py-2.5 rounded-xl bg-[#0C2340] hover:bg-[#15325B] disabled:bg-slate-200 disabled:text-slate-500 text-white font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Complete OCR Verification</span>
              </button>
              {needsReviewCount > 0 && (
                <span className="text-[11px] text-amber-700">
                  Review remaining {needsReviewCount} item{needsReviewCount === 1 ? '' : 's'} first.
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* Collapsible Raw OCR Text (Read-Only, tucked away cleanly) */}
      <div className="app-card bg-white dark:bg-[#0C2340] overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            {showRaw ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <span>Raw Extracted OCR Text (Read-Only)</span>
          </button>
          {auditData?.raw_ocr_text && (
            <button
              type="button"
              onClick={copyRaw}
              className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-slate-100 cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}
        </div>
        {showRaw && (
          <div className="p-4 pt-0">
            <pre className="p-3.5 rounded-xl bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap max-h-64">
              {auditData?.raw_ocr_text || 'No raw OCR text recorded.'}
            </pre>
          </div>
        )}
      </div>

      {/* 6. Edit & Correct Popup Modal */}
      {modalItem && (
        <div className="fixed inset-0 z-50 bg-[#0C2340]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#0C2340] rounded-2xl border border-slate-200 dark:border-white/[0.15] shadow-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-white/[0.08] pb-3">
              <h3 className="text-sm font-extrabold text-[#0C2340] dark:text-white">Edit & Correct — {modalItem.label}</h3>
              <button type="button" onClick={() => setModalItem(null)} className="p-1 text-slate-400 hover:text-[#0C2340] cursor-pointer" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-[11px] font-bold uppercase text-slate-400 block mb-1">Original Extracted Text (Immutable)</span>
                <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-white/[0.06] font-mono text-slate-700 dark:text-slate-200 break-words">
                  {modalItem.originalText}
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Corrected Text *</label>
                <input
                  type="text"
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-white/[0.15] bg-white dark:bg-slate-900 font-mono text-[#0C2340] dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500 block mb-1">Note (Optional)</label>
                <input
                  type="text"
                  value={draftNote}
                  onChange={(e) => setDraftNote(e.target.value)}
                  placeholder="Optional verification note"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-white/[0.15] bg-white dark:bg-slate-900 text-[#0C2340] dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setModalItem(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving…' : 'Save Correction'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
