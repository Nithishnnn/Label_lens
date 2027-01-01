import React, { useMemo, useState } from 'react';
import {
  CheckCircle2, AlertTriangle, XCircle, HelpCircle, ChevronDown, ChevronUp,
  Scale, ShieldCheck, FlaskConical, Tag, ScanBarcode, Calendar, Package,
  ListChecks, Apple, FileText, Info
} from 'lucide-react';
import { isMeaningfulValue, parseNutrientReading } from '../lib/nutritionValidator';

// =============================================================================
// Visual Status Tokens (White & Navy UI + Green / Red / Orange / Grey)
// =============================================================================
const STATUS_META = {
  passed: {
    label: 'Passed',
    tooltip: 'Required declaration found or value passed the verified check.',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    icon: CheckCircle2,
  },
  review: {
    label: 'Needs Review',
    tooltip: 'Could not be verified automatically — please check the physical package.',
    badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    icon: AlertTriangle,
  },
  violation: {
    label: 'Violation',
    tooltip: 'Verified violation flagged from the label declaration or breach of a checked rule.',
    badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
    icon: XCircle,
  },
  no_limit: {
    label: 'No Legal Limit',
    tooltip: 'No applicable numeric FSSAI maximum exists for this nutrient.',
    badge: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-white/[0.08] dark:text-slate-300 dark:border-white/[0.14]',
    icon: HelpCircle,
  },
  optional: {
    label: 'Optional',
    tooltip: 'Informational packaging element — not mandatory on every product.',
    badge: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-white/[0.08] dark:text-slate-300 dark:border-white/[0.14]',
    icon: Info,
  },
};

const NUTRIENT_SPECS = [
  { id: 'energy', label: 'Energy', unit: 'kcal', physicalMax: 900, physicalLabel: '900 kcal', patterns: [/energy|calor|kcal/i] },
  { id: 'protein', label: 'Protein', unit: 'g', physicalMax: 100, physicalLabel: '100 g', patterns: [/\bprotein/i] },
  { id: 'total_fat', label: 'Total Fat', unit: 'g', physicalMax: 100, physicalLabel: '100 g', patterns: [/total\s*fat|^fat\b/i] },
  { id: 'saturated_fat', label: 'Saturated Fat', unit: 'g', physicalMax: 100, physicalLabel: '100 g', patterns: [/saturated/i] },
  { id: 'trans_fat', label: 'Trans Fat', unit: 'g', physicalMax: 100, physicalLabel: '100 g', patterns: [/trans\s*fat/i], onlyIfPresent: true },
  { id: 'carbohydrates', label: 'Carbohydrates', unit: 'g', physicalMax: 100, physicalLabel: '100 g', patterns: [/carb/i] },
  { id: 'total_sugar', label: 'Total Sugar', unit: 'g', physicalMax: 100, physicalLabel: '100 g', patterns: [/total\s*sugar|^sugars?$/i, /(?<!added\s)\bsugar/i] },
  { id: 'added_sugar', label: 'Added Sugar', unit: 'g', physicalMax: 100, physicalLabel: '100 g', patterns: [/added\s*sugar/i] },
  { id: 'sodium', label: 'Sodium', unit: 'mg', physicalMax: 100000, physicalLabel: '100,000 mg', patterns: [/sodium|salt/i] },
];

function parseBasisAmount(basisStr) {
  if (!isMeaningfulValue(basisStr)) return null;
  const m = String(basisStr).match(/(\d+(?:\.\d+)?)\s*(g|ml)\b/i);
  if (!m) return null;
  const amount = parseFloat(m[1]);
  const unit = m[2].toLowerCase() === 'ml' ? 'ml' : 'g';
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { amount, unit };
}

function formatNum(n, unit = '') {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const rounded = Math.abs(n) >= 100 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
  return `${rounded}${unit ? ` ${unit}` : ''}`;
}

/**
 * Dynamic axis maximum — NEVER hardcoded to e.g. 20 g or 100 g.
 * Scales strictly from the actual value(s) with readable rounded headroom.
 */
function computeDynamicAxisMax(maxValue) {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 1;
  const padded = maxValue * 1.22;
  const magnitude = Math.pow(10, Math.floor(Math.log10(padded)));
  const normalized = padded / magnitude;
  let niceFactor = 10;
  if (normalized <= 1.2) niceFactor = 1.2;
  else if (normalized <= 1.5) niceFactor = 1.5;
  else if (normalized <= 2) niceFactor = 2;
  else if (normalized <= 2.5) niceFactor = 2.5;
  else if (normalized <= 3) niceFactor = 3;
  else if (normalized <= 4) niceFactor = 4;
  else if (normalized <= 5) niceFactor = 5;
  else if (normalized <= 6) niceFactor = 6;
  else if (normalized <= 8) niceFactor = 8;
  return niceFactor * magnitude;
}

function StatusBadge({ status, text }) {
  const cfg = STATUS_META[status] || STATUS_META.review;
  const Icon = cfg.icon;
  return (
    <span
      title={cfg.tooltip}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${cfg.badge}`}
    >
      <Icon className="w-3 h-3 shrink-0" />
      <span>{text || cfg.label}</span>
    </span>
  );
}

/**
 * Unified Horizontal Comparison Bar (single shared dynamic scale).
 * - When a verified limit (or physical pack-mass check) exists:
 *     Green marker = reference limit, Product marker = actual product value.
 *     Green = within limit, Red = exceeds limit.
 * - When NO numeric FSSAI legal limit exists:
 *     Grey track = no applicable numeric legal limit (orange fill if OCR uncertain).
 */
function ComparisonBar({
  productVal,
  limitVal,
  limitLabel,
  unit,
  isUncertain = false,
  barTone = 'no_limit', // 'passed' | 'violation' | 'review' | 'no_limit'
}) {
  if (productVal === null || productVal === undefined || !Number.isFinite(productVal)) {
    return (
      <div className="space-y-1 min-w-0">
        <div className="h-2.5 w-full rounded-full border border-dashed border-slate-300 dark:border-white/[0.2] bg-slate-50 dark:bg-white/[0.04]" />
        <div className="text-[11px] text-slate-400">Not detected on scanned image</div>
      </div>
    );
  }

  // Shared-scale bar when a real numeric limit/reference exists
  if (limitVal !== null && Number.isFinite(limitVal) && limitVal > 0) {
    const exceeds = productVal > limitVal;
    const axisMax = computeDynamicAxisMax(Math.max(limitVal, productVal));
    const limitPct = Math.max(4, Math.min(94, (limitVal / axisMax) * 100));
    const productPct = Math.max(2, Math.min(98, (productVal / axisMax) * 100));
    const diff = productVal - limitVal;

    return (
      <div className="space-y-1.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] font-mono">
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-600" />
            {limitLabel}: {formatNum(limitVal, unit)}
          </span>
          <span className={`inline-flex items-center gap-1 font-bold ${exceeds ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
            <span className={`w-2 h-2 rounded-full ${exceeds ? 'bg-rose-600' : 'bg-[#0C2340] dark:bg-white'}`} />
            Product: {formatNum(productVal, unit)}
          </span>
        </div>

        <div className="relative h-3 w-full rounded-full bg-slate-100 dark:bg-white/[0.08]">
          {/* Within-limit fill (green) */}
          <div
            className="absolute top-0 bottom-0 left-0 bg-emerald-500 transition-all duration-300"
            style={{
              width: `${exceeds ? limitPct : productPct}%`,
              borderRadius: exceeds ? '9999px 0 0 9999px' : '9999px',
            }}
          />
          {/* Remaining buffer inside limit */}
          {!exceeds && (
            <div
              className="absolute top-0 bottom-0 bg-emerald-200/70 dark:bg-emerald-500/20"
              style={{ left: `${productPct}%`, width: `${Math.max(0, limitPct - productPct)}%` }}
            />
          )}
          {/* Exceeds-limit segment (red) */}
          {exceeds && (
            <div
              className="absolute top-0 bottom-0 bg-rose-500 rounded-r-full transition-all duration-300"
              style={{ left: `${limitPct}%`, width: `${Math.max(2, productPct - limitPct)}%` }}
            />
          )}
          {/* Reference limit marker */}
          <div
            className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-emerald-800 dark:bg-emerald-300 z-10"
            style={{ left: `calc(${limitPct}% - 1px)` }}
            title={`${limitLabel}: ${formatNum(limitVal, unit)}`}
          />
          {/* Product marker */}
          <div
            className={`absolute -top-1 -bottom-1 w-1 rounded-full shadow-sm z-20 ${exceeds ? 'bg-rose-700' : 'bg-[#0C2340] dark:bg-white'}`}
            style={{ left: `calc(${productPct}% - 2px)` }}
            title={`Product: ${formatNum(productVal, unit)}`}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className={`font-semibold ${exceeds ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
            {exceeds
              ? `${formatNum(diff, unit)} above ${limitLabel.toLowerCase()}`
              : `${formatNum(Math.abs(diff), unit)} below ${limitLabel.toLowerCase()}`}
          </span>
          <span className="font-mono text-slate-400">Scale: 0–{formatNum(axisMax, unit)}</span>
        </div>
      </div>
    );
  }

  // No applicable numeric FSSAI legal limit — neutral grey scale calculated dynamically from productVal
  const axisMax = computeDynamicAxisMax(productVal);
  const pct = Math.max(3, Math.min(96, (productVal / axisMax) * 100));
  const fillClass = isUncertain || barTone === 'review'
    ? 'bg-amber-400'
    : 'bg-slate-400 dark:bg-slate-500';

  return (
    <div className="space-y-1.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">No numeric legal limit</span>
        <span className={`font-mono font-bold ${isUncertain ? 'text-amber-700 dark:text-amber-300' : 'text-[#0C2340] dark:text-white'}`}>
          {formatNum(productVal, unit)}
        </span>
      </div>
      <div className="relative h-2.5 w-full rounded-full bg-slate-100 dark:bg-white/[0.08]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${fillClass}`}
          style={{ width: `${pct}%` }}
        />
        <div
          className={`absolute -top-0.5 -bottom-0.5 w-1 rounded-full ${isUncertain ? 'bg-amber-700' : 'bg-[#0C2340] dark:bg-white'}`}
          style={{ left: `calc(${pct}% - 2px)` }}
          title={`Product value: ${formatNum(productVal, unit)}`}
        />
      </div>
      <div className="flex justify-between text-[10px] font-mono text-slate-400">
        <span>0 {unit}</span>
        <span>Scale: {formatNum(axisMax, unit)}</span>
      </div>
    </div>
  );
}

export default function FssaiRulesVisual({
  auditData,
  nutritionValidation,
  ingredientRows = [],
  fssaiLic,
  vegDetected,
  nonVegDetected,
  netQuantity,
}) {
  // Section 4 collapsible rule groups — ALL collapsed by default
  const [openGroups, setOpenGroups] = useState({
    nutrition: false,
    ingredients: false,
    labelling: false,
    packaging: false,
  });

  const toggleGroup = (key) => setOpenGroups((p) => ({ ...p, [key]: !p[key] }));

  const pInfo = auditData?.parsed_label?.product_information || auditData?.structured_inspection?.product_information || {};
  const regDetails = auditData?.structured_inspection?.regulatory_details || auditData?.parsed_label?.regulatory_details || {};
  const dates = auditData?.structured_inspection?.dates_and_batch || auditData?.parsed_label?.manufacturing_and_expiry || {};
  const servingBasisStr = auditData?.parsed_label?.nutrition_facts?.serving_basis
    || auditData?.structured_inspection?.nutrition_table?.['Serving Size']
    || '';
  const ocrConf = typeof auditData?.ocr_metadata?.average_confidence === 'number'
    ? (auditData.ocr_metadata.average_confidence <= 1
      ? Math.round(auditData.ocr_metadata.average_confidence * 1000) / 10
      : Math.round(auditData.ocr_metadata.average_confidence * 10) / 10)
    : null;

  const isLiquid = /\b\d+(?:\.\d+)?\s*(ml|l)\b/i.test(`${netQuantity || ''} ${servingBasisStr}`);
  const displayBasisUnit = isLiquid ? 'ml' : 'g';
  const declaredServing = parseBasisAmount(servingBasisStr);
  const displayBasisLabel = `per 100 ${displayBasisUnit}`;

  // ---------------------------------------------------------------------------
  // Build nutrient comparisons (dynamic scaling, ZERO invented legal maximums)
  // ---------------------------------------------------------------------------
  const nutrientItems = useMemo(() => {
    const rawTable = auditData?.nutrition_table
      || auditData?.structured_inspection?.nutrition_table
      || auditData?.parsed_label?.nutritional_information?.per_100g
      || auditData?.parsed_label?.nutrition_facts
      || {};
    const compViolations = Array.isArray(auditData?.compliance_result?.violations)
      ? auditData.compliance_result.violations
      : [];

    const rawEntries = Object.entries(rawTable).filter(([k, v]) => !/serving/i.test(k) && isMeaningfulValue(v));

    return NUTRIENT_SPECS
      .map((spec) => {
        const match = rawEntries.find(([k]) => {
          if (spec.id === 'total_sugar' && /added\s*sugar/i.test(k)) return false;
          return spec.patterns.some((rx) => rx.test(k));
        });
        if (!match && spec.onlyIfPresent) return null;

        const validatedRow = (nutritionValidation?.rows || []).find((r) => r.id === spec.id);
        const nutrientViolation = compViolations.find((v) =>
          spec.patterns.some((rx) => rx.test(`${v?.issue || ''} ${v?.clause || ''}`))
        );

        // Optional future-proof hook: use verified statutory numeric limit ONLY if backend supplies one
        const backendLimitVal = typeof nutrientViolation?.limit_value === 'number' && Number.isFinite(nutrientViolation.limit_value)
          ? nutrientViolation.limit_value
          : null;

        if (!match) {
          return {
            id: `nutr_${spec.id}`,
            category: 'nutrition',
            label: spec.label,
            unit: spec.unit,
            present: false,
            originalPrinted: null,
            wasConverted: false,
            normalizedVal: null,
            valueDisplay: 'Not detected',
            basisLabel: displayBasisLabel,
            referenceText: 'Declaration required',
            limitVal: null,
            limitLabel: null,
            status: nutrientViolation ? 'violation' : 'review',
            badgeText: nutrientViolation ? 'Violation' : 'Needs Review',
            explanation: nutrientViolation
              ? nutrientViolation.issue
              : `${spec.label} was not read from the scanned nutrition table.`,
            whyItMatters: 'Missing nutrition values make it harder to verify the label or compare products.',
            whatToCheck: 'Check the nutrition facts table on the original package and re-scan if cropped or blurry.',
            regRef: nutrientViolation?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(3)',
            isUncertain: true,
          };
        }

        const rawVal = String(match[1]).trim();
        const parsed = parseNutrientReading(rawVal);

        let unit = parsed.unit || spec.unit;
        let numeric = parsed.numeric;
        let normalizedVal = numeric;
        let wasConverted = false;
        let basisLabel = displayBasisLabel;

        if (numeric !== null) {
          if (spec.id === 'energy' && unit === 'kJ') {
            normalizedVal = numeric / 4.184;
            unit = 'kcal';
            wasConverted = true;
          } else if (spec.id === 'sodium' && unit === 'g') {
            normalizedVal = numeric * 1000;
            unit = 'mg';
            wasConverted = true;
          } else if (spec.unit === 'g' && unit === 'mg') {
            normalizedVal = numeric / 1000;
            unit = 'g';
            wasConverted = true;
          }

          const explicitlyPer100 = /\/\s*100\s*(?:g|ml)\b|\bper\s*100\s*(?:g|ml)\b/i.test(rawVal);
          const explicitlyPerServing = /serv/i.test(rawVal);
          const isPerServing = explicitlyPerServing || (declaredServing && declaredServing.amount !== 100 && !explicitlyPer100);
          if (isPerServing && declaredServing && declaredServing.amount > 0 && declaredServing.amount !== 100) {
            normalizedVal = normalizedVal * (100 / declaredServing.amount);
            wasConverted = true;
          } else if (isPerServing && !declaredServing) {
            basisLabel = 'per serving';
          }
        }

        const isUncertain = Boolean(parsed.ocrCharGlitch || !parsed.unit || numeric === null);
        const exceedsPhysical = normalizedVal !== null && basisLabel !== 'per serving' && normalizedVal > spec.physicalMax;
        const isCrossInvalid = validatedRow?.status === 'red' && !exceedsPhysical;

        let limitVal = backendLimitVal;
        let limitLabel = backendLimitVal !== null ? 'Verified FSSAI limit' : null;
        let referenceText = backendLimitVal !== null
          ? `Max ${formatNum(backendLimitVal, spec.unit)} ${basisLabel}`
          : 'Declaration required';
        let status = 'passed';
        let badgeText = 'Declared';
        let explanation = `${spec.label} is clearly declared on the nutrition panel. No fixed legal maximum applies to this nutrient.`;
        let whyItMatters = 'Helps consumers understand what is inside the food.';
        let whatToCheck = 'No extra action needed unless you want to compare the reading with the pack.';

        if (nutrientViolation) {
          status = 'violation';
          badgeText = 'Violation';
          explanation = nutrientViolation.issue;
          referenceText = backendLimitVal !== null ? `Max ${formatNum(backendLimitVal, spec.unit)} ${basisLabel}` : 'Applicable FSSAI rule';
          whyItMatters = 'A verified rule issue was flagged during compliance checking.';
          whatToCheck = 'Inspect the printed label carefully and verify whether the claim or value is accurate.';
        } else if (exceedsPhysical) {
          // Physical pack-mass sanity check (clearly distinguished from a statutory nutrient cap)
          limitVal = spec.physicalMax;
          limitLabel = spec.id === 'energy' ? 'Max possible' : 'Pack weight';
          referenceText = `Max ${spec.physicalLabel} ${basisLabel}`;
          status = 'violation';
          badgeText = 'Invalid Value';
          explanation = spec.id === 'energy'
            ? 'This energy number is higher than physically possible for 100 g of food.'
            : `${spec.label} cannot weigh more than the entire 100 ${displayBasisUnit} product.`;
          whyItMatters = 'This usually indicates an OCR decimal mistake (not necessarily a legal breach).';
          whatToCheck = 'Compare this number against the actual package and fix it in OCR Verification.';
        } else if (isCrossInvalid) {
          status = 'review';
          badgeText = 'Needs Review';
          explanation = validatedRow?.explanation || 'This number does not match other nutrients on the same panel.';
          whyItMatters = 'Cross-nutrient mismatches often mean one digit or unit was misread.';
          whatToCheck = 'Verify this nutrient and its related rows against the printed table.';
        } else if (isUncertain) {
          status = 'review';
          badgeText = 'Needs Review';
          explanation = 'The number or unit could not be read reliably from the image.';
          whyItMatters = 'A misread digit or missing unit can distort nutrient comparisons.';
          whatToCheck = 'Double-check this row on the physical label.';
        } else if (validatedRow?.status === 'yellow') {
          status = 'review';
          badgeText = 'Needs Review';
          explanation = validatedRow?.explanation || 'Please double-check this value against the printed label.';
          whyItMatters = 'This reading was flagged as uncertain during validation.';
          whatToCheck = 'Verify the printed value on the nutrition table.';
        }

        return {
          id: `nutr_${spec.id}`,
          category: 'nutrition',
          label: spec.label,
          unit: spec.unit,
          present: true,
          originalPrinted: rawVal,
          wasConverted,
          normalizedVal,
          valueDisplay: normalizedVal !== null ? formatNum(normalizedVal, spec.unit) : rawVal,
          basisLabel,
          referenceText,
          limitVal,
          limitLabel,
          status,
          badgeText,
          explanation,
          whyItMatters,
          whatToCheck,
          regRef: nutrientViolation?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(3)',
          isUncertain,
        };
      })
      .filter(Boolean);
  }, [auditData, nutritionValidation, declaredServing, displayBasisLabel, displayBasisUnit]);

  // ---------------------------------------------------------------------------
  // Build regulatory declaration items (Ingredients, Labelling, Packaging)
  // ---------------------------------------------------------------------------
  const declarationItems = useMemo(() => {
    const compViolations = Array.isArray(auditData?.compliance_result?.violations)
      ? auditData.compliance_result.violations
      : [];
    const findV = (rx) => compViolations.find((v) => rx.test(`${v?.issue || ''} ${v?.clause || ''}`));

    const mfg = isMeaningfulValue(dates?.manufacturing_date || dates?.date_of_manufacture)
      ? (dates?.manufacturing_date || dates?.date_of_manufacture)
      : null;
    const exp = isMeaningfulValue(dates?.expiry_date || dates?.best_before)
      ? (dates?.expiry_date || dates?.best_before)
      : null;
    const barcode = isMeaningfulValue(auditData?.cv_objects?.barcodes?.barcode_value || regDetails?.barcode_value)
      ? (auditData?.cv_objects?.barcodes?.barcode_value || regDetails?.barcode_value)
      : null;
    const licDigits = isMeaningfulValue(fssaiLic) ? String(fssaiLic).replace(/\D/g, '') : '';
    const insList = ingredientRows.filter((r) => r.insCode);

    const ingV = findV(/ingredient/i);
    const addV = findV(/additive|ins\b|color|preservative/i);
    const licV = findV(/license|licence|fssai\s*no/i);
    const vegV = findV(/veg|non-veg/i);
    const mfgV = findV(/manufactur|pkd/i);
    const expV = findV(/expiry|best\s*before/i);
    const qtyV = findV(/net\s*qty|net\s*quantity|net\s*weight/i);

    return [
      {
        id: 'decl_ingredients',
        category: 'ingredients',
        icon: ListChecks,
        label: 'Ingredients List',
        referenceText: 'List all ingredients in descending weight order',
        valueDisplay: ingredientRows.length > 0 ? `${ingredientRows.length} item(s) found` : 'Not detected',
        status: ingV ? 'violation' : ingredientRows.length > 0 ? 'passed' : 'review',
        badgeText: ingV ? 'Violation' : ingredientRows.length > 0 ? 'Passed' : 'Needs Review',
        explanation: ingV ? ingV.issue : ingredientRows.length > 0 ? 'Ingredient list was found on the label.' : 'No ingredient list was detected in the uploaded image.',
        whyItMatters: 'Lets shoppers see the main ingredients and check for dietary restrictions.',
        whatToCheck: ingredientRows.length > 0 ? 'Review exact wording on the package if any item looks unclear.' : 'Upload a sharp photo of the ingredients panel.',
        regRef: ingV?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(2)',
      },
      {
        id: 'decl_additives',
        category: 'ingredients',
        icon: FlaskConical,
        label: 'Food Additives (INS)',
        referenceText: 'Declare class name & INS code (verify category rule)',
        valueDisplay: insList.length > 0 ? `${insList.length} code(s): ${insList.slice(0, 3).map((a) => a.insCode).join(', ')}` : 'None detected',
        status: addV ? 'violation' : insList.length > 0 ? 'review' : 'passed',
        badgeText: addV ? 'Violation' : insList.length > 0 ? 'Rule verification required' : 'None detected',
        explanation: addV
          ? addV.issue
          : insList.length > 0
          ? 'Additive codes were found; category-specific permission needs manual confirmation.'
          : 'No INS additive codes appeared in the scanned text.',
        whyItMatters: 'Some additives are restricted to specific food categories or maximum levels.',
        whatToCheck: insList.length > 0 ? 'Confirm each additive is allowed for this exact food category.' : 'Verify the ingredients panel visually if print was very small.',
        regRef: addV?.clause || 'FSS (Food Products Standards & Food Additives) Reg., 2011',
      },
      {
        id: 'decl_license',
        category: 'labelling',
        icon: ShieldCheck,
        label: 'FSSAI Licence Number',
        referenceText: '14-digit licence number + FSSAI logo',
        valueDisplay: isMeaningfulValue(fssaiLic) ? fssaiLic : 'Not detected',
        status: licV ? 'violation' : licDigits.length === 14 ? 'passed' : 'review',
        badgeText: licV ? 'Violation' : licDigits.length === 14 ? 'Passed' : 'Needs Review',
        explanation: licV ? licV.issue : licDigits.length === 14 ? 'A 14-digit licence number was found on the label.' : 'A valid 14-digit licence number could not be confirmed.',
        whyItMatters: 'Identifies the registered food business responsible for this product.',
        whatToCheck: licDigits.length === 14 ? 'Optionally confirm active status on foscos.fssai.gov.in.' : 'Check the back panel for the FSSAI logo and 14-digit number.',
        regRef: licV?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(4)(c)',
      },
      {
        id: 'decl_veg',
        category: 'labelling',
        icon: Tag,
        label: 'Veg / Non-Veg Symbol',
        referenceText: 'Green circle (veg) or brown triangle (non-veg)',
        valueDisplay: vegDetected ? 'Vegetarian (green mark)' : nonVegDetected ? 'Non-vegetarian (brown mark)' : 'Not detected',
        status: vegV ? 'violation' : vegDetected || nonVegDetected ? 'passed' : 'review',
        badgeText: vegV ? 'Violation' : vegDetected || nonVegDetected ? 'Passed' : 'Needs Review',
        explanation: vegV ? vegV.issue : vegDetected || nonVegDetected ? 'The dietary symbol was detected on the package.' : 'No veg or non-veg mark was spotted in the photo.',
        whyItMatters: 'Lets consumers quickly confirm whether a product is vegetarian.',
        whatToCheck: 'Check the front corner of the pack where the dietary mark is usually printed.',
        regRef: vegV?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(4)(b)',
      },
      {
        id: 'decl_mfg',
        category: 'packaging',
        icon: Calendar,
        label: 'Manufacturing Date',
        referenceText: 'Show date of manufacture or packing',
        valueDisplay: mfg || 'Not detected',
        status: mfgV ? 'violation' : mfg ? 'passed' : 'review',
        badgeText: mfgV ? 'Violation' : mfg ? 'Passed' : 'Needs Review',
        explanation: mfgV ? mfgV.issue : mfg ? 'Manufacturing date was detected on the package.' : 'Manufacturing date was not detected in the scanned image.',
        whyItMatters: 'Helps verify product freshness and shelf-life calculations.',
        whatToCheck: 'Look at the stamped side flap, lid, or crimp seam on the physical pack.',
        regRef: mfgV?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(9)',
      },
      {
        id: 'decl_exp',
        category: 'packaging',
        icon: Calendar,
        label: 'Expiry / Best-Before Date',
        referenceText: 'Show expiry, Use By, or Best Before date',
        valueDisplay: exp || 'Not detected',
        status: expV ? 'violation' : exp ? 'passed' : 'review',
        badgeText: expV ? 'Violation' : exp ? 'Passed' : 'Needs Review',
        explanation: expV ? expV.issue : exp ? 'Expiry or best-before date was detected.' : 'Expiry or best-before date was not detected in the photo.',
        whyItMatters: 'Consuming expired food can be unsafe or lower quality.',
        whatToCheck: 'Always verify the printed expiry date on the physical package before eating.',
        regRef: expV?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(10)',
      },
      {
        id: 'decl_qty',
        category: 'packaging',
        icon: Package,
        label: 'Net Quantity',
        referenceText: 'Standard metric unit (g, kg, ml, L)',
        valueDisplay: isMeaningfulValue(netQuantity) ? netQuantity : 'Not detected',
        status: qtyV ? 'violation' : isMeaningfulValue(netQuantity) ? 'passed' : 'review',
        badgeText: qtyV ? 'Violation' : isMeaningfulValue(netQuantity) ? 'Passed' : 'Needs Review',
        explanation: qtyV ? qtyV.issue : isMeaningfulValue(netQuantity) ? 'Net quantity was detected on the label.' : 'Net quantity could not be read from the photo.',
        whyItMatters: 'Shows the actual weight or volume of food excluding packaging.',
        whatToCheck: 'Check the front display panel for the weight or volume.',
        regRef: qtyV?.clause || 'FSS (Labelling and Display) Reg., 2020 — Reg. 5(8) & Legal Metrology Rules, 2011',
      },
      {
        id: 'decl_barcode',
        category: 'packaging',
        icon: ScanBarcode,
        label: 'Barcode / GTIN',
        referenceText: 'Optional retail identifier',
        valueDisplay: barcode || 'Not detected',
        status: barcode ? 'passed' : 'optional',
        badgeText: barcode ? 'Detected' : 'Optional',
        explanation: barcode ? 'A retail barcode was detected.' : 'No barcode was read. Barcodes are generally optional on food labels.',
        whyItMatters: 'Used mainly for retail checkout and inventory tracking.',
        whatToCheck: 'No action required if absent.',
        regRef: 'Retail Packaging Identification (informational)',
      },
    ];
  }, [auditData, ingredientRows, fssaiLic, vegDetected, nonVegDetected, netQuantity, dates, regDetails]);

  // ---------------------------------------------------------------------------
  // Section 1: Exact Dynamic Counts (Passed + Review + Violations)
  // Optional absent barcode excluded so optional fields never skew compliance.
  // ---------------------------------------------------------------------------
  const scoredItems = useMemo(
    () => [...nutrientItems, ...declarationItems].filter((x) => x.status !== 'optional'),
    [nutrientItems, declarationItems]
  );
  const totalRulesChecked = scoredItems.length;
  const passedCount = scoredItems.filter((x) => x.status === 'passed').length;
  const reviewCount = scoredItems.filter((x) => x.status === 'review').length;
  const violationCount = scoredItems.filter((x) => x.status === 'violation').length;

  // ---------------------------------------------------------------------------
  // Section 3: Important Violations & Issues (actual detected issues ONLY)
  // Also folds in any unmatched backend statutory violations (e.g. misleading claims)
  // ---------------------------------------------------------------------------
  const importantIssues = useMemo(() => {
    const flagged = scoredItems
      .filter((item) => item.status === 'violation' || item.status === 'review')
      .map((item) => ({
        id: item.id,
        title: item.label,
        severity: item.status, // 'violation' | 'review'
        badge: item.badgeText,
        whatIsWrong: item.explanation,
        whyItMatters: item.whyItMatters,
        whatToCheck: item.whatToCheck,
      }));

    // Include any verified backend violations not already matched to a row above (e.g. Claims vs Ingredients)
    const compViolations = Array.isArray(auditData?.compliance_result?.violations)
      ? auditData.compliance_result.violations
      : [];
    const seenIssues = new Set(flagged.map((f) => f.whatIsWrong.toLowerCase()));
    for (let i = 0; i < compViolations.length; i += 1) {
      const v = compViolations[i];
      const issueText = String(v?.issue || '').trim();
      if (!issueText || seenIssues.has(issueText.toLowerCase())) continue;
      seenIssues.add(issueText.toLowerCase());
      flagged.push({
        id: `backend_v_${i}`,
        title: v?.clause ? String(v.clause).split('—')[0].split('-')[0].trim() : 'Compliance Issue',
        severity: 'violation',
        badge: 'Violation',
        whatIsWrong: issueText,
        whyItMatters: 'This conflict or omission was flagged directly against an FSSAI labelling or claims rule.',
        whatToCheck: 'Verify the exact claim and declaration printed on the physical package.',
      });
    }

    // Violations first, then Needs Review
    return flagged.sort((a, b) => (a.severity === 'violation' ? 0 : 1) - (b.severity === 'violation' ? 0 : 1));
  }, [scoredItems, auditData]);

  // ---------------------------------------------------------------------------
  // Section 4: 4 Collapsible Regulatory Categories (all collapsed by default)
  // ---------------------------------------------------------------------------
  const ruleGroups = useMemo(() => ([
    {
      key: 'nutrition',
      title: 'Nutrition Rules',
      icon: Apple,
      note: 'FSSAI requires nutrition declarations on most packaged foods. Health reference thresholds are kept separate under Health Risks — not treated as legal limits here.',
      items: nutrientItems,
    },
    {
      key: 'ingredients',
      title: 'Ingredients Rules',
      icon: FlaskConical,
      note: 'Multi-ingredient packaged foods must declare ingredients and food additives with their INS code or name where applicable.',
      items: declarationItems.filter((x) => x.category === 'ingredients'),
    },
    {
      key: 'labelling',
      title: 'Food Labelling Rules',
      icon: ShieldCheck,
      note: 'Mandatory identity markers help consumers trace the food business operator and dietary status.',
      items: declarationItems.filter((x) => x.category === 'labelling'),
    },
    {
      key: 'packaging',
      title: 'Packaging Rules',
      icon: Package,
      note: 'Date marking and net quantity rules ensure freshness transparency and fair weight comparison.',
      items: declarationItems.filter((x) => x.category === 'packaging'),
    },
  ]), [nutrientItems, declarationItems]);

  return (
    <div className="space-y-6 w-full min-w-0">
      {/* ================================================================= */}
      {/* 1. COMPLIANCE OVERVIEW (3 Summary Cards + Minimal Header)         */}
      {/* ================================================================= */}
      <section className="app-card p-5 bg-white dark:bg-[#0C2340] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold text-[#0C2340] dark:text-white">
              FSSAI Compliance Overview
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
              <strong className="font-mono text-[#0C2340] dark:text-white">{totalRulesChecked}</strong> rules checked
              {' • '}Comparison basis: <strong>{displayBasisLabel}</strong>
              {pInfo?.food_category ? ` • ${pInfo.food_category}` : ''}
              {ocrConf !== null ? ` • OCR confidence: ${ocrConf}%` : ''}
            </p>
          </div>

          {/* Minimal legend */}
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" /> Passed / Within limit
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600" /> Violation / Exceeds
            </span>
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Needs Review
            </span>
            <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> No numeric legal limit
            </span>
          </div>
        </div>

        {/* EXACTLY 3 SUMMARY CARDS */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 block">Rules Passed</span>
              <span className="text-2xl font-black font-mono text-emerald-700 dark:text-emerald-200">{passedCount}</span>
            </div>
            <CheckCircle2 className="w-7 h-7 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>

          <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 block">Needs Review</span>
              <span className="text-2xl font-black font-mono text-amber-700 dark:text-amber-200">{reviewCount}</span>
            </div>
            <AlertTriangle className="w-7 h-7 text-amber-600 dark:text-amber-400 shrink-0" />
          </div>

          <div className="p-4 rounded-xl bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-rose-800 dark:text-rose-300 block">Violations</span>
              <span className="text-2xl font-black font-mono text-rose-700 dark:text-rose-200">{violationCount}</span>
            </div>
            <XCircle className="w-7 h-7 text-rose-600 dark:text-rose-400 shrink-0" />
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* 2. PRODUCT VS FSSAI RULE COMPARISON (Main Visual Feature)         */}
      {/* ================================================================= */}
      <section className="app-card bg-white dark:bg-[#0C2340] overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white">
              Product vs FSSAI Rule Comparison
            </h3>
          </div>
          {declaredServing && (
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-300 bg-slate-100 dark:bg-white/[0.08] px-2.5 py-0.5 rounded-full">
              Serving on pack: {declaredServing.amount} {declaredServing.unit}
            </span>
          )}
        </div>

        {/* Column headers (desktop only) */}
        <div className="hidden md:grid md:grid-cols-12 gap-4 px-5 py-2.5 bg-slate-50 dark:bg-white/[0.04] border-b border-slate-100 dark:border-white/[0.08] text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-300">
          <div className="col-span-3">Nutrient</div>
          <div className="col-span-2">FSSAI Reference</div>
          <div className="col-span-2">Product Value</div>
          <div className="col-span-5">Visual Comparison</div>
        </div>

        {/* Nutrient rows */}
        <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
          {nutrientItems.map((item) => (
            <div
              key={item.id}
              className="grid grid-cols-1 md:grid-cols-12 gap-2.5 md:gap-4 px-4 sm:px-5 py-3.5 items-center hover:bg-slate-50/70 dark:hover:bg-white/[0.03] transition-colors"
            >
              {/* Nutrient name + badge */}
              <div className="md:col-span-3 flex md:flex-col items-center md:items-start justify-between gap-1.5 min-w-0">
                <span className="text-sm font-bold text-[#0C2340] dark:text-white">{item.label}</span>
                <StatusBadge
                  status={item.status === 'passed' && item.limitVal === null ? 'passed' : item.status}
                  text={item.badgeText}
                />
              </div>

              {/* FSSAI Reference */}
              <div className="md:col-span-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="md:hidden font-semibold text-slate-400 mr-1.5">Ref:</span>
                <span>{item.referenceText}</span>
              </div>

              {/* Product Value */}
              <div className="md:col-span-2 min-w-0">
                <span className="md:hidden text-xs font-semibold text-slate-400 mr-1.5">Product:</span>
                <span className="text-sm font-black font-mono text-[#0C2340] dark:text-white">
                  {item.valueDisplay}
                </span>
                {item.present && (
                  <span className="text-[11px] text-slate-500 ml-1">{item.basisLabel}</span>
                )}
                {item.wasConverted && item.originalPrinted && (
                  <span className="block text-[10px] font-mono text-slate-400 truncate" title={item.originalPrinted}>
                    Printed: {item.originalPrinted}
                  </span>
                )}
              </div>

              {/* Dynamic Shared-Scale Horizontal Comparison Bar */}
              <div className="md:col-span-5 min-w-0">
                <ComparisonBar
                  productVal={item.normalizedVal}
                  limitVal={item.limitVal}
                  limitLabel={item.limitLabel}
                  unit={item.unit}
                  isUncertain={item.isUncertain}
                  barTone={item.status}
                />
              </div>
            </div>
          ))}
        </div>

        {/* Compact Key Declarations Grid (no duplicate nutrient cards!) */}
        <div className="border-t border-slate-200 dark:border-white/[0.1] bg-slate-50/50 dark:bg-white/[0.02] p-4 sm:p-5 space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-300">
            Mandatory Label & Packaging Checks
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {declarationItems.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-white dark:bg-[#0C2340] border border-slate-200 dark:border-white/[0.1] flex flex-col justify-between gap-1.5 min-w-0"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span className="text-xs font-bold text-[#0C2340] dark:text-white truncate">{item.label}</span>
                    </div>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 truncate" title={item.valueDisplay}>
                    {item.valueDisplay}
                  </div>
                  <div>
                    <StatusBadge status={item.status} text={item.badgeText} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* 3. IMPORTANT VIOLATIONS (Actual Detected Issues Only)             */}
      {/* ================================================================= */}
      <section className="app-card p-5 bg-white dark:bg-[#0C2340] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>Important Violations & Issues</span>
          </h3>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">
            {importantIssues.length} detected
          </span>
        </div>

        {importantIssues.length === 0 ? (
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex items-center gap-2.5 text-sm font-medium text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>No violations or review issues were detected on the scanned label. Always confirm details on the physical pack.</span>
          </div>
        ) : (
          <div className="space-y-2.5">
            {importantIssues.map((issue) => {
              const isViolation = issue.severity === 'violation';
              return (
                <div
                  key={issue.id}
                  className={`p-4 rounded-xl border border-l-4 space-y-2 ${
                    isViolation
                      ? 'bg-rose-50/40 dark:bg-rose-500/[0.06] border-rose-200 dark:border-rose-500/30 border-l-rose-600'
                      : 'bg-amber-50/40 dark:bg-amber-500/[0.06] border-amber-200 dark:border-amber-500/30 border-l-amber-500'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-extrabold text-[#0C2340] dark:text-white">{issue.title}</h4>
                    <StatusBadge status={issue.severity} text={issue.badge} />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-slate-700 dark:text-slate-200">
                    <div>
                      <span className="font-bold text-[#0C2340] dark:text-white block">What is wrong?</span>
                      <span>{issue.whatIsWrong}</span>
                    </div>
                    <div>
                      <span className="font-bold text-[#0C2340] dark:text-white block">Why does it matter?</span>
                      <span>{issue.whyItMatters}</span>
                    </div>
                    <div>
                      <span className="font-bold text-[#0C2340] dark:text-white block">What should you check?</span>
                      <span>{issue.whatToCheck}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* 4. DETAILED RULE INFORMATION (Expandable, Collapsed by Default)   */}
      {/* ================================================================= */}
      <section className="app-card bg-white dark:bg-[#0C2340] overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-white/[0.08]">
          <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#0C2340] dark:text-blue-400 shrink-0" />
            <span>Detailed Rule Information</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
            Expand any section below to inspect rule citations and extracted values.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-white/[0.08]">
          {ruleGroups.map((group) => {
            const Icon = group.icon;
            const isOpen = Boolean(openGroups[group.key]);
            const groupViolations = group.items.filter((i) => i.status === 'violation').length;
            const groupReview = group.items.filter((i) => i.status === 'review').length;

            return (
              <div key={group.key}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={isOpen}
                  className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 text-blue-700 dark:text-blue-300 shrink-0" />
                    <span className="text-sm font-bold text-[#0C2340] dark:text-white">{group.title}</span>
                    <span className="text-[11px] font-mono text-slate-400">({group.items.length})</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {groupViolations > 0 && (
                      <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/15 px-2 py-0.5 rounded-full">
                        {groupViolations} violation{groupViolations > 1 ? 's' : ''}
                      </span>
                    )}
                    {groupReview > 0 && (
                      <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 px-2 py-0.5 rounded-full">
                        {groupReview} review
                      </span>
                    )}
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="px-5 pb-4 pt-1 bg-slate-50/50 dark:bg-white/[0.02] space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-300">{group.note}</p>
                    <div className="divide-y divide-slate-200/70 dark:divide-white/[0.08] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0C2340] overflow-hidden">
                      {group.items.map((item) => (
                        <div key={item.id} className="p-3.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-start text-xs">
                          <div className="md:col-span-3">
                            <span className="font-bold text-[#0C2340] dark:text-white block">{item.label}</span>
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 break-words">{item.regRef}</span>
                          </div>
                          <div className="md:col-span-4 text-slate-600 dark:text-slate-300">
                            {item.explanation}
                          </div>
                          <div className="md:col-span-3 font-mono text-[#0C2340] dark:text-white break-words">
                            {item.originalPrinted || item.valueDisplay}
                            {item.wasConverted && (
                              <span className="block text-[10px] text-slate-400">
                                Normalized: {item.valueDisplay} {item.basisLabel}
                              </span>
                            )}
                          </div>
                          <div className="md:col-span-2 md:text-right">
                            <StatusBadge status={item.status} text={item.badgeText} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
