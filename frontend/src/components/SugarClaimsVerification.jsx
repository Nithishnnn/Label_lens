import React, { useMemo, useState } from 'react';
import {
  CheckCircle2, AlertTriangle, XCircle, ChevronDown, ChevronUp,
  BadgeCheck, Info, Image as ImageIcon
} from 'lucide-react';
import { verifySugarAndSweetenerClaims } from '../lib/sugarClaimsVerifier';

const STATUS_UI = {
  green: {
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    row: 'hover:bg-emerald-50/30 dark:hover:bg-emerald-500/[0.04]',
    icon: CheckCircle2,
    iconColor: 'text-emerald-600 dark:text-emerald-400',
  },
  orange: {
    badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    row: 'bg-amber-50/20 hover:bg-amber-50/40 dark:bg-amber-500/[0.03]',
    icon: AlertTriangle,
    iconColor: 'text-amber-600 dark:text-amber-400',
  },
  red: {
    badge: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
    row: 'bg-rose-50/25 hover:bg-rose-50/45 dark:bg-rose-500/[0.05]',
    icon: XCircle,
    iconColor: 'text-rose-600 dark:text-rose-400',
  },
};

const GROUP_LABELS = [
  { key: 'refinedSugars', title: 'Refined & Ordinary Sugars', tone: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30' },
  { key: 'naturalSugars', title: 'Natural / Unrefined Sugars', tone: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30' },
  { key: 'artificialSweeteners', title: 'Artificial Sweeteners', tone: 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30' },
  { key: 'naturalAltSweeteners', title: 'Plant-Derived Sweeteners', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' },
  { key: 'polyols', title: 'Sugar Alcohols (Polyols)', tone: 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30' },
];

function StatusPill({ status, label }) {
  const cfg = STATUS_UI[status] || STATUS_UI.orange;
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${cfg.badge}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

function formatSugarValue(field) {
  if (!field?.present) return 'Not detected';
  if (field.normalizedG === null) return field.raw;
  const num = Math.round(field.normalizedG * 100) / 100;
  return `${num} g ${field.basis}`;
}

export default function SugarClaimsVerification({ auditData, netQuantity = '' }) {
  const [openRules, setOpenRules] = useState({});
  const toggleRule = (id) => setOpenRules((prev) => ({ ...prev, [id]: !prev[id] }));

  const result = useMemo(
    () => verifySugarAndSweetenerClaims(auditData, netQuantity),
    [auditData, netQuantity]
  );

  const { comparisons, summary, sugarNutrition, sweetenerScan, sweetenerNotices } = result;
  const imageUrls = useMemo(() => {
    const arr = Array.isArray(auditData?.image_signed_urls) ? auditData.image_signed_urls.filter(Boolean) : [];
    if (arr.length > 0) return arr;
    return auditData?.image_signed_url ? [auditData.image_signed_url] : [];
  }, [auditData?.image_signed_urls, auditData?.image_signed_url]);

  const panelNames = auditData?.image_names || [];

  return (
    <div className="space-y-4 w-full min-w-0">
      {/* Header & Actual Sugar Info from Nutrition Label */}
      <section className="app-card p-5 bg-white dark:bg-[#0C2340] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
              <BadgeCheck className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>Sugar & Sweetener Claims Verification</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Compares front-package claims against back-package ingredients and nutrition values from your uploaded photos.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.08] text-[#0C2340] dark:text-white font-mono">
              Total Sugars: <strong>{formatSugarValue(sugarNutrition.totalSugar)}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.08] text-[#0C2340] dark:text-white font-mono">
              Added Sugars: <strong>{formatSugarValue(sugarNutrition.addedSugar)}</strong>
            </span>
          </div>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { label: 'Claims Found', val: summary.totalClaims, cls: 'bg-slate-50 dark:bg-white/[0.05] border-slate-200 dark:border-white/[0.1] text-[#0C2340] dark:text-white' },
            { label: 'Supported', val: summary.supported, cls: 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300' },
            { label: 'Needs Verification', val: summary.review, cls: 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300' },
            { label: 'Contradicted', val: summary.contradicted, cls: 'bg-rose-50/70 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-300' },
          ].map((c) => (
            <div key={c.label} className={`p-3 rounded-xl border ${c.cls}`}>
              <span className="text-[11px] font-semibold opacity-85 block">{c.label}</span>
              <span className="text-xl font-black font-mono">{c.val}</span>
            </div>
          ))}
        </div>

        {/* Existing uploaded panel previews (no duplicate upload controls) */}
        {imageUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {imageUrls.slice(0, 4).map((url, idx) => (
              <div
                key={url}
                className="flex items-center gap-2 p-1.5 pr-3 rounded-lg bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.1]"
              >
                <img
                  src={url}
                  alt={panelNames[idx] || `Panel ${idx + 1}`}
                  className="w-10 h-10 object-cover rounded border border-slate-200 dark:border-white/[0.1] bg-white"
                />
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 max-w-[140px] truncate">
                  {panelNames[idx] || `Panel ${idx + 1}`}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Main Comparison Table: Front Claim vs Back Evidence vs Sugar Info vs Result */}
      <section className="app-card bg-white dark:bg-[#0C2340] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#0C2340] dark:text-white">
            Front Claim vs Back-Label Evidence
          </h3>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
              <span className="w-2 h-2 rounded-full bg-emerald-600" /> Supported
            </span>
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
              <span className="w-2 h-2 rounded-full bg-amber-500" /> Needs verification
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
              <span className="w-2 h-2 rounded-full bg-rose-600" /> Contradicted
            </span>
          </div>
        </div>

        {comparisons.length === 0 ? (
          <div className="p-6 text-center space-y-1.5">
            <Info className="w-6 h-6 mx-auto text-slate-400" />
            <p className="text-sm font-bold text-[#0C2340] dark:text-white">
              No sugar or sweetener claims detected on the uploaded label text.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              If your package shows a claim like &ldquo;Sugar Free&rdquo; or &ldquo;No Added Sugar&rdquo;, make sure the front panel text was captured clearly in your original scan.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden lg:grid lg:grid-cols-12 gap-3 px-5 py-2.5 bg-slate-50 dark:bg-white/[0.04] border-b border-slate-100 dark:border-white/[0.08] text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-300">
              <div className="col-span-2">Front Claim</div>
              <div className="col-span-3">Back-Label Evidence</div>
              <div className="col-span-2">Sugar (Nutrition)</div>
              <div className="col-span-2">Result</div>
              <div className="col-span-3">Explanation</div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {comparisons.map((row) => {
                const ui = STATUS_UI[row.status] || STATUS_UI.orange;
                const isOpen = Boolean(openRules[row.id]);
                return (
                  <div key={row.id} className={`px-5 py-3.5 transition-colors ${ui.row}`}>
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 lg:gap-3 items-start text-xs">
                      <div className="lg:col-span-2 min-w-0">
                        <span className="lg:hidden text-[10px] font-bold uppercase text-slate-400 block">Front claim</span>
                        <span className="font-extrabold text-[#0C2340] dark:text-white block">{row.label}</span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate" title={row.sourceLabel}>
                          {row.sourceLabel}
                        </span>
                      </div>

                      <div className="lg:col-span-3 min-w-0 text-slate-700 dark:text-slate-200 font-medium break-words">
                        <span className="lg:hidden text-[10px] font-bold uppercase text-slate-400 block">Back-label evidence</span>
                        {row.backEvidence}
                      </div>

                      <div className="lg:col-span-2 font-mono text-[11px] text-[#0C2340] dark:text-slate-200 space-y-0.5">
                        <span className="lg:hidden text-[10px] font-sans font-bold uppercase text-slate-400 block">Nutrition sugar</span>
                        <div>Total: <strong>{formatSugarValue(sugarNutrition.totalSugar)}</strong></div>
                        <div>Added: <strong>{formatSugarValue(sugarNutrition.addedSugar)}</strong></div>
                      </div>

                      <div className="lg:col-span-2">
                        <span className="lg:hidden text-[10px] font-bold uppercase text-slate-400 block mb-0.5">Result</span>
                        <StatusPill status={row.status} label={row.resultLabel} />
                      </div>

                      <div className="lg:col-span-3 space-y-1 text-slate-600 dark:text-slate-300">
                        <p className="leading-snug">{row.explanation}</p>
                        <button
                          type="button"
                          onClick={() => toggleRule(row.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 dark:text-blue-300 hover:underline cursor-pointer"
                        >
                          <span>{isOpen ? 'Hide FSSAI rule' : 'View FSSAI rule'}</span>
                          {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="mt-2.5 p-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[11px] text-slate-600 dark:text-slate-300">
                        <strong className="text-[#0C2340] dark:text-white">Applicable Rule: </strong>
                        {row.fssaiRule}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Back-Label Sugars & Alternative Sweeteners Found */}
      <section className="app-card p-5 bg-white dark:bg-[#0C2340] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#0C2340] dark:text-white">
            Sugars & Sweeteners Detected in Ingredients
          </h3>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {sweetenerScan.detected.length} found
          </span>
        </div>

        {sweetenerScan.detected.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {sweetenerScan.hasIngredientsData
              ? 'No common sugars, syrups, artificial sweeteners, or sugar alcohols were found in the extracted ingredients list.'
              : 'Ingredients list was not clearly extracted from the uploaded photo(s), so sweeteners could not be checked.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {GROUP_LABELS.filter((g) => sweetenerScan[g.key].length > 0).map((g) => (
              <div key={g.key} className="p-3 rounded-xl bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] space-y-1.5">
                <span className="text-[11px] font-bold text-[#0C2340] dark:text-white block">{g.title}</span>
                <div className="flex flex-wrap gap-1.5">
                  {sweetenerScan[g.key].map((item) => (
                    <span key={item.id} className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${g.tone}`}>
                      {item.name}{item.ins ? ` (${item.ins})` : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {sweetenerNotices.length > 0 && (
          <div className="pt-1 space-y-1.5">
            {sweetenerNotices.map((msg) => (
              <div key={msg} className="p-2.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-500/30 text-[11px] text-blue-900 dark:text-blue-200 flex items-start gap-2">
                <Info className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span>{msg}</span>
              </div>
            ))}
          </div>
        )}

        {!imageUrls.length && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 pt-1">
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Analyzed using extracted text from the current scan (no cloud image preview available).</span>
          </div>
        )}
      </section>
    </div>
  );
}
