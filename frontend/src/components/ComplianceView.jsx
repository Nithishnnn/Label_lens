import React, { useState } from 'react';
import { ShieldCheck, Download, Printer, ScanLine } from 'lucide-react';
import { downloadAuditPdf, saveAuditToCloud } from '../lib/api';
import { cleanProductName } from '../lib/formatters';
import FssaiComparisonDashboard from './FssaiComparisonDashboard';

export default function ComplianceView({
  auditData,
  activeSection = 'overview',
  onSectionChange = () => {},
  onNavigateToComplaints,
  onNavigateToScanner,
}) {
  const [downloading, setDownloading] = useState(false);
  const [retryingSave, setRetryingSave] = useState(false);
  const [retrySavedMsg, setRetrySavedMsg] = useState('');
  const [retryErrorMsg, setRetryErrorMsg] = useState('');

  if (!auditData) {
    return (
      <div className="app-card max-w-2xl mx-auto p-10 text-center space-y-4 my-8">
        <div className="w-16 h-16 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
          <ShieldCheck className="w-8 h-8" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-base font-bold text-[#0C2340] dark:text-white">No Product Inspected Yet</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            Scan or upload food packaging photos to inspect FSSAI rules, validate nutrition values, review ingredients, and view plain-English recommendations.
          </p>
        </div>
        {onNavigateToScanner && (
          <button
            type="button"
            onClick={onNavigateToScanner}
            className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-2 cursor-pointer shadow-sm"
          >
            <ScanLine className="w-4 h-4" />
            <span>Scan Food Label</span>
          </button>
        )}
      </div>
    );
  }

  const pInfo = auditData.parsed_label?.product_information || auditData.structured_inspection?.product_information || {};
  const structured = auditData.structured_inspection || {};
  const regDetails = structured.regulatory_details || auditData.parsed_label?.regulatory_details || {};
  const datesInfo = structured.dates_and_batch || auditData.parsed_label?.manufacturing_and_expiry || {};
  const cvObjects = auditData.cv_objects || {};

  const rawPName = pInfo.product_name || 'Packaged Food Product';
  const brand = pInfo.brand_name || '';
  const manufacturer = pInfo.manufacturer_name || pInfo.brand_name || '';
  const cleanTitle = cleanProductName(rawPName, brand || manufacturer);
  const category = pInfo.food_category || '';
  const netQuantity = pInfo.net_quantity || '';
  const mfgDate = datesInfo.manufacturing_date || datesInfo.date_of_manufacture || '';
  const expiryDate = datesInfo.expiry_date || datesInfo.best_before || '';
  const batchNo = datesInfo.batch_number || regDetails.batch_number || '';
  const fssaiLic = regDetails.fssai_license_number || '';
  const barcodeVal = cvObjects.barcodes?.barcode_value || regDetails.barcode_value || '';
  const vegDetected = Boolean(cvObjects.symbols?.veg_symbol?.detected || regDetails.veg_logo_detected || regDetails.is_vegetarian === true);
  const nonVegDetected = Boolean(cvObjects.symbols?.non_veg_symbol?.detected || regDetails.non_veg_logo_detected);

  const rawNutrition = auditData.nutrition_table
    || structured.nutrition_table
    || auditData.parsed_label?.nutritional_information?.per_100g
    || auditData.parsed_label?.nutrition_facts
    || {};

  const ingredientsList = (auditData.ingredients_list && auditData.ingredients_list.length > 0)
    ? auditData.ingredients_list
    : (structured.ingredients_list && structured.ingredients_list.length > 0)
    ? structured.ingredients_list
    : (auditData.parsed_label?.ingredients || []);

  const handleDownloadPdf = async () => {
    try {
      setDownloading(true);
      await downloadAuditPdf(auditData);
    } catch {
      alert('Unable to generate PDF report right now. Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  const handleRetrySave = async () => {
    setRetryingSave(true);
    setRetrySavedMsg('');
    setRetryErrorMsg('');
    try {
      await saveAuditToCloud(auditData);
      setRetrySavedMsg('Inspection saved successfully.');
    } catch (err) {
      setRetryErrorMsg(err.message || 'Unable to save inspection. Please try again.');
    } finally {
      setRetryingSave(false);
    }
  };

  const isSaved = Boolean(retrySavedMsg || auditData.supabase_sync?.saved === true);
  const isSaveFailed = !isSaved && auditData.supabase_sync?.saved === false && auditData.supabase_sync?.reason !== 'unauthenticated';
  const needsLoginToSave = !isSaved && auditData.supabase_sync?.reason === 'unauthenticated';
  const ocrNeedsAttention = Boolean(
    auditData.ocr_warning ||
    auditData.ocr_metadata?.extraction_status === 'partial' ||
    auditData.ocr_metadata?.extraction_status === 'empty' ||
    ingredientsList.length === 0
  );

  const handleDownloadJson = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(auditData, null, 2));
    const a = document.createElement('a');
    a.setAttribute('href', dataStr);
    a.setAttribute('download', `labellens_${cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '_')}.json`);
    a.click();
    a.remove();
  };

  const handleDownloadCsv = () => {
    let csv = 'Nutritional Parameter,Declared Value\n';
    Object.entries(rawNutrition).forEach(([k, v]) => {
      csv += `"${k}","${v ?? ''}"\n`;
    });
    csv += '\nIngredients\n';
    ingredientsList.forEach((ing, i) => {
      csv += `"${i + 1}","${String(ing).replace(/"/g, '""')}"\n`;
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `labellens_${cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '_')}.csv`;
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadTxt = () => {
    const comp = auditData.compliance_result || {};
    const violations = comp.violations || [];
    const txt = [
      'LABELLENS PRODUCT INSPECTION & FSSAI COMPARISON REPORT',
      `Product: ${cleanTitle}`,
      `Brand: ${brand || 'Not detected'}`,
      `FSSAI License: ${fssaiLic || 'Not detected'}`,
      `Net Weight: ${netQuantity || 'Not detected'}`,
      '',
      'FLAGGED FINDINGS:',
      violations.length > 0
        ? violations.map((v, i) => `${i + 1}. ${v.issue} [${v.clause || 'FSSAI'}]`).join('\n')
        : 'No verified statutory violations flagged from extracted label text.',
      '',
      'NUTRITION VALUES:',
      Object.entries(rawNutrition).map(([k, v]) => `- ${k}: ${v}`).join('\n') || 'None detected.',
      '',
      'INGREDIENTS:',
      ingredientsList.join(', ') || 'None detected.',
    ].join('\n');
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `labellens_${cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '_')}.txt`;
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full min-w-0 space-y-3.5 pb-10 print-report-root">
      {/* Compact Product Inspection Header */}
      <div className="app-card px-4 py-2.5 sm:px-5 sm:py-3 border-t-2 border-t-[#0C2340] dark:border-t-emerald-500 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0 flex-1">
          <h1 className="text-sm sm:text-base font-extrabold text-[#0C2340] dark:text-white tracking-tight break-words">
            {cleanTitle}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
            <span>Brand: <strong className="text-[#0C2340] dark:text-white">{brand || 'Not detected'}</strong></span>
            <span className="text-slate-300 dark:text-slate-600">|</span>
            <span>Net Wt: <strong className="text-[#0C2340] dark:text-white font-mono">{netQuantity || 'Not detected'}</strong></span>
            {category && (
              <>
                <span className="text-slate-300 dark:text-slate-600">|</span>
                <span>Category: <strong className="text-[#0C2340] dark:text-white">{category}</strong></span>
              </>
            )}
          </div>
        </div>

        <div className="no-print flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloading}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Generating…' : 'Download PDF'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-[#0C2340] dark:text-white border border-slate-300 dark:border-white/[0.15] font-bold text-[11px] inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5 text-[#0C2340] dark:text-emerald-400" />
            <span>Print Report</span>
          </button>
        </div>
      </div>

      {/* Product Inspection Dashboard (controlled via left sidebar) */}
      <FssaiComparisonDashboard
        auditData={auditData}
        activeSection={activeSection}
        onSectionChange={onSectionChange}
        statusNotifications={{
          isSaved,
          retrySavedMsg,
          isSaveFailed,
          retryErrorMsg,
          retryingSave,
          onRetrySave: handleRetrySave,
          needsLoginToSave,
          ocrNeedsAttention,
        }}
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
        rawNutrition={rawNutrition}
        onDownloadPdf={handleDownloadPdf}
        downloadingPdf={downloading}
        onDownloadJson={handleDownloadJson}
        onDownloadCsv={handleDownloadCsv}
        onDownloadTxt={handleDownloadTxt}
        onPrint={() => window.print()}
        onNavigateToComplaints={onNavigateToComplaints}
      />
    </div>
  );
}
