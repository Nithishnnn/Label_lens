/**
 * frontend/src/lib/nutritionValidator.js
 * ==============================================================================
 * Plain-English validation engine for LabelLens Product Inspection.
 *
 * Strictly separates:
 *   1. Mathematical Validation (physical mass / cross-nutrient checks)
 *   2. OCR Mistake Check (low-confidence lines, character glitches, missing units)
 *   3. Legal FSSAI Check (statutory labelling rules grounded in FSSAI 2020/2019/2011)
 *   4. Health Observations (informational guidance — NOT legal requirements)
 *
 * 4-State Result System:
 *   - 'green'  : Compliant / Valid
 *   - 'yellow' : Needs review / Unverified
 *   - 'red'    : Verified violation / Invalid value
 *   - 'grey'   : Not applicable / Not detected
 *
 * ZERO fabrication: never invents product values, mandatory nutrition limits,
 * or regulatory compliance determinations without extracted evidence.
 * ==============================================================================
 */

export const CORE_NUTRIENTS = [
  { key: 'energy', label: 'Energy', patterns: [/energy|calor|kcal/i], defaultUnit: 'kcal', maxPer100g: 950 },
  { key: 'protein', label: 'Protein', patterns: [/\bprotein/i], defaultUnit: 'g', maxPer100g: 100 },
  { key: 'total_fat', label: 'Total Fat', patterns: [/total\s*fat|^fat\b/i], defaultUnit: 'g', maxPer100g: 100 },
  { key: 'saturated_fat', label: 'Saturated Fat', patterns: [/saturated/i], defaultUnit: 'g', maxPer100g: 100 },
  { key: 'trans_fat', label: 'Trans Fat', patterns: [/trans\s*fat/i], defaultUnit: 'g', maxPer100g: 100 },
  { key: 'carbohydrates', label: 'Carbohydrates', patterns: [/carb/i], defaultUnit: 'g', maxPer100g: 100 },
  { key: 'total_sugar', label: 'Total Sugar', patterns: [/total\s*sugar|^sugars?$/i, /(?<!added\s)\bsugar/i], defaultUnit: 'g', maxPer100g: 100 },
  { key: 'added_sugar', label: 'Added Sugar', patterns: [/added\s*sugar/i], defaultUnit: 'g', maxPer100g: 100 },
  { key: 'sodium', label: 'Sodium', patterns: [/sodium|salt/i], defaultUnit: 'mg', maxPer100g: 100000 },
  { key: 'fiber', label: 'Dietary Fibre', patterns: [/fib(er|re)/i], defaultUnit: 'g', maxPer100g: 100 },
];

const EXTRA_NUTRIENT_SPECS = [
  { key: 'cholesterol', label: 'Cholesterol', patterns: [/cholesterol/i], defaultUnit: 'mg', maxPer100g: 100000 },
];

const ALL_SPECS = [...CORE_NUTRIENTS, ...EXTRA_NUTRIENT_SPECS];

const NULL_TOKENS = new Set([
  '', 'null', 'none', 'n/a', 'na', 'not available', 'not detected',
  'not declared', 'unknown', '—', '-'
]);

export function isMeaningfulValue(val) {
  if (val === null || val === undefined) return false;
  return !NULL_TOKENS.has(String(val).trim().toLowerCase());
}

export function parseNutrientReading(rawValue) {
  if (!isMeaningfulValue(rawValue)) {
    return { present: false, raw: '', numeric: null, unit: '', basis: 'per 100 g', ocrCharGlitch: false, cleanedCandidate: null };
  }
  const raw = String(rawValue).trim();
  const basisMatch = raw.match(/\/\s*(100\s*g|100\s*ml|serv(?:ing)?)/i);
  const basis = basisMatch ? `per ${basisMatch[1].replace(/\s+/g, ' ').toLowerCase()}` : 'per 100 g';
  const mainPart = basisMatch ? raw.slice(0, basisMatch.index).trim() : raw;

  const ocrCharGlitch = /[0-9][OoIl]|[OoIl][0-9]/.test(mainPart);
  const normalized = mainPart
    .replace(/(?<=[0-9])[Oo](?=[0-9.\s]|$)|(?<=^|\s)[Oo](?=[0-9.])/g, '0')
    .replace(/(?<=[0-9])[lI](?=[0-9.\s]|$)|(?<=^|\s)[lI](?=[0-9.])/g, '1');

  const numMatch = normalized.match(/-?\d+(?:[.,]\d+)?/);
  const numeric = numMatch ? parseFloat(numMatch[0].replace(',', '.')) : null;
  const remainder = numMatch ? normalized.slice(numMatch.index + numMatch[0].length).trim() : '';
  const unitMatch = remainder.match(/^(kcal|kj|mcg|µg|mg|g|%)/i);
  let unit = unitMatch ? unitMatch[1].toLowerCase() : '';
  if (unit === 'kj') unit = 'kJ';
  if (unit === 'µg') unit = 'mcg';

  return {
    present: true,
    raw,
    numeric: Number.isFinite(numeric) ? numeric : null,
    unit,
    basis,
    ocrCharGlitch,
    cleanedCandidate: ocrCharGlitch ? normalized : null,
  };
}

function toGrams(numeric, unit) {
  if (numeric === null) return null;
  if (unit === 'g' || unit === '') return numeric;
  if (unit === 'mg') return numeric / 1000;
  if (unit === 'mcg') return numeric / 1e6;
  return null;
}

function toMilligrams(numeric, unit) {
  if (numeric === null) return null;
  if (unit === 'mg' || unit === '') return numeric;
  if (unit === 'g') return numeric * 1000;
  if (unit === 'mcg') return numeric / 1000;
  return null;
}

function matchSpecForKey(rawKey) {
  // Check Added Sugar BEFORE generic Sugar
  if (/added\s*sugar/i.test(rawKey)) {
    return CORE_NUTRIENTS.find((s) => s.key === 'added_sugar');
  }
  return ALL_SPECS.find((s) => s.key !== 'added_sugar' && s.patterns.some((p) => p.test(rawKey))) || null;
}

/**
 * Validates extracted nutrition entries and ALWAYS outputs the 10 standard nutrients
 * (marking absent ones as GREY "Not detected" without fabricating numbers).
 * Keeps Mathematical Validation, OCR Mistake Checks, and Legal Checks distinct.
 */
export function validateNutritionTable(rawNutrition = {}, netQuantityStr = '') {
  const entries = Object.entries(rawNutrition || {}).filter(([, v]) => isMeaningfulValue(v));
  const netWeightMatch = String(netQuantityStr || '').match(/(\d+(?:\.\d+)?)\s*(g|kg|ml|l)\b/i);
  let netWeightGrams = null;
  if (netWeightMatch) {
    const qty = parseFloat(netWeightMatch[1]);
    const u = netWeightMatch[2].toLowerCase();
    netWeightGrams = (u === 'kg' || u === 'l') ? qty * 1000 : qty;
  }

  const parsedMap = {};
  const extraRows = [];

  for (const [rawKey, rawVal] of entries) {
    const spec = matchSpecForKey(rawKey);
    const parsed = parseNutrientReading(rawVal);
    const rowId = spec ? spec.key : rawKey.toLowerCase().replace(/[^a-z0-9]+/g, '_');

    const unit = parsed.unit || '';
    const displayUnit = unit || (spec ? spec.defaultUnit : '—');
    const checks = [];
    let status = 'green'; // 'green' | 'yellow' | 'red' | 'grey'
    let resultLabel = 'VALID VALUE';
    let validationType = 'Mathematical Validation';
    let explanation = 'This number makes physical sense for the stated serving basis.';
    let suggestedFix = null;
    let errorType = null;

    if (parsed.numeric === null) {
      status = 'yellow';
      resultLabel = 'NEEDS REVIEW';
      validationType = 'OCR Mistake Check';
      explanation = `We could not read a clear number from "${parsed.raw}". Please check the printed nutrition table.`;
      checks.push('Could not parse a numeric value — possible OCR misread or text formatting.');
      errorType = 'Unparseable Nutrition Value';
    } else {
      if (parsed.numeric < 0) {
        status = 'red';
        resultLabel = 'INVALID VALUE';
        validationType = 'Mathematical Validation';
        explanation = 'A nutrient amount cannot be less than zero. Verify the OCR text or label.';
        checks.push(`Negative value detected (${parsed.numeric}).`);
        suggestedFix = `${Math.abs(parsed.numeric)}${unit ? ' ' + unit : ''}`;
        errorType = 'Invalid Negative Value';
      }

      if (parsed.ocrCharGlitch) {
        if (status === 'green') {
          status = 'yellow';
          resultLabel = 'NEEDS REVIEW';
          validationType = 'OCR Mistake Check';
          explanation = `A letter may have been read instead of a digit (for example, O instead of 0) in "${parsed.raw}".`;
        }
        checks.push(`OCR letter/digit mix found in "${parsed.raw}".`);
        suggestedFix = parsed.cleanedCandidate;
        errorType = errorType || 'OCR Character Substitution';
      }

      if (!parsed.unit && status === 'green') {
        status = 'yellow';
        resultLabel = 'NEEDS REVIEW';
        validationType = 'OCR Mistake Check';
        explanation = 'No unit (like g, mg, or kcal) was read beside this number. Check the label to confirm the unit.';
        checks.push(`Missing measurement unit next to ${parsed.numeric}.`);
        suggestedFix = spec ? `${parsed.numeric} ${spec.defaultUnit}` : null;
        errorType = errorType || 'Missing Unit';
      }

      const isPer100 = !parsed.basis || parsed.basis.includes('100');
      if (spec && isPer100 && status !== 'red') {
        if (spec.key === 'energy') {
          const kcal = unit === 'kJ' ? parsed.numeric / 4.184 : parsed.numeric;
          if (kcal > 950) {
            status = 'red';
            resultLabel = 'INVALID VALUE';
            validationType = 'Mathematical Validation';
            explanation = `${parsed.numeric} ${unit || 'kcal'} per 100 g exceeds the maximum energy density possible in food (~900 kcal for pure fat). The OCR reading or label needs verification.`;
            checks.push(`Physical energy cap exceeded: ~${Math.round(kcal)} kcal > 900 kcal/100 g.`);
            suggestedFix = `${(parsed.numeric / 10).toFixed(1)} ${unit || 'kcal'}`;
            errorType = 'Mathematical Impossibility (Energy > 900 kcal/100 g)';
          }
        } else if (spec.defaultUnit === 'g') {
          const gVal = toGrams(parsed.numeric, unit);
          if (gVal !== null && gVal > 100) {
            status = 'red';
            resultLabel = 'INVALID VALUE';
            validationType = 'Mathematical Validation';
            explanation = `${spec.label} cannot exceed the total product mass on the same 100 g basis (${gVal} g per 100 g). The OCR extraction or printed declaration needs verification.`;
            checks.push(`Mass conservation check failed: ${gVal} g > 100 g per 100 g basis.`);
            const div10 = gVal / 10;
            suggestedFix = div10 <= 100 ? `${div10} g/100 g` : null;
            errorType = 'Physical Impossibility / Suspected Decimal Drop';
          }
        } else if (spec.defaultUnit === 'mg') {
          const mgVal = toMilligrams(parsed.numeric, unit);
          if (mgVal !== null && mgVal > 100000) {
            status = 'red';
            resultLabel = 'INVALID VALUE';
            validationType = 'Mathematical Validation';
            explanation = `${spec.label} (${mgVal} mg per 100 g) is heavier than 100 g of food itself. Check the OCR text or label.`;
            checks.push(`Mass conservation check failed: ${mgVal} mg > 100,000 mg per 100 g.`);
            suggestedFix = `${mgVal / 10} mg/100 g`;
            errorType = 'Physical Impossibility (Mass > 100 g/100 g)';
          }
        }
      }

      if (checks.length === 0) {
        checks.push(`Passed mathematical range check on a ${parsed.basis || 'per 100 g'} basis. Note: this validates math consistency, not a mandatory FSSAI limit.`);
      }
    }

    const rowObj = {
      id: rowId,
      nutrient: spec ? spec.label : rawKey,
      rawKey,
      present: true,
      extractedValue: parsed.raw,
      numericValue: parsed.numeric,
      unit: unit || (spec ? `${displayUnit} (missing unit)` : '—'),
      rawUnit: unit,
      basis: parsed.basis || 'per 100 g',
      validationType,
      status, // 'green' | 'yellow' | 'red' | 'grey'
      resultLabel,
      explanation,
      checks,
      suggestedFix,
      errorType,
    };
    parsedMap[rowId] = rowObj;
    if (!spec) extraRows.push(rowObj);
  }

  // Cross-nutrient mathematical checks
  const totalSugar = parsedMap.total_sugar;
  const addedSugar = parsedMap.added_sugar;
  const carbs = parsedMap.carbohydrates;
  const protein = parsedMap.protein;
  const totalFat = parsedMap.total_fat;
  const satFat = parsedMap.saturated_fat;
  const transFat = parsedMap.trans_fat;
  const energy = parsedMap.energy;

  if (totalSugar && carbs && totalSugar.numericValue !== null && carbs.numericValue !== null) {
    const sg = toGrams(totalSugar.numericValue, totalSugar.rawUnit);
    const cg = toGrams(carbs.numericValue, carbs.rawUnit);
    if (sg !== null && cg !== null && sg > cg + 1.0) {
      totalSugar.status = 'red';
      totalSugar.resultLabel = 'INVALID VALUE';
      totalSugar.validationType = 'Mathematical Validation';
      totalSugar.explanation = `Total Sugar (${sg} g) is greater than Total Carbohydrates (${cg} g). Sugars are part of carbohydrates, so this needs verification.`;
      totalSugar.checks.push(`Cross-check failed: Total Sugar (${sg} g) > Carbohydrates (${cg} g).`);
      totalSugar.errorType = totalSugar.errorType || 'Cross-Nutrient Mismatch (Sugar > Carbs)';
    }
  }

  if (addedSugar && totalSugar && addedSugar.numericValue !== null && totalSugar.numericValue !== null) {
    const ag = toGrams(addedSugar.numericValue, addedSugar.rawUnit);
    const tg = toGrams(totalSugar.numericValue, totalSugar.rawUnit);
    if (ag !== null && tg !== null && ag > tg + 0.5) {
      addedSugar.status = 'red';
      addedSugar.resultLabel = 'INVALID VALUE';
      addedSugar.validationType = 'Mathematical Validation';
      addedSugar.explanation = `Added Sugar (${ag} g) cannot be higher than Total Sugar (${tg} g). Check OCR or the printed table.`;
      addedSugar.checks.push(`Cross-check failed: Added Sugar (${ag} g) > Total Sugar (${tg} g).`);
      addedSugar.errorType = addedSugar.errorType || 'Cross-Nutrient Mismatch (Added > Total Sugar)';
    }
  }

  if (satFat && totalFat && satFat.numericValue !== null && totalFat.numericValue !== null) {
    const sfg = toGrams(satFat.numericValue, satFat.rawUnit);
    const fg = toGrams(totalFat.numericValue, totalFat.rawUnit);
    if (sfg !== null && fg !== null && sfg > fg + 0.5) {
      satFat.status = 'red';
      satFat.resultLabel = 'INVALID VALUE';
      satFat.validationType = 'Mathematical Validation';
      satFat.explanation = `Saturated Fat (${sfg} g) cannot exceed Total Fat (${fg} g).`;
      satFat.checks.push(`Cross-check failed: Saturated Fat (${sfg} g) > Total Fat (${fg} g).`);
      satFat.errorType = satFat.errorType || 'Cross-Nutrient Mismatch (Sat Fat > Total Fat)';
    }
  }

  if (transFat && totalFat && transFat.numericValue !== null && totalFat.numericValue !== null) {
    const tfg = toGrams(transFat.numericValue, transFat.rawUnit);
    const fg = toGrams(totalFat.numericValue, totalFat.rawUnit);
    if (tfg !== null && fg !== null && tfg > fg + 0.5) {
      transFat.status = 'red';
      transFat.resultLabel = 'INVALID VALUE';
      transFat.validationType = 'Mathematical Validation';
      transFat.explanation = `Trans Fat (${tfg} g) cannot exceed Total Fat (${fg} g).`;
      transFat.checks.push(`Cross-check failed: Trans Fat (${tfg} g) > Total Fat (${fg} g).`);
      transFat.errorType = transFat.errorType || 'Cross-Nutrient Mismatch (Trans Fat > Total Fat)';
    }
  }

  const crossWarnings = [];
  if (protein && carbs && totalFat) {
    const pg = toGrams(protein.numericValue, protein.rawUnit);
    const cg = toGrams(carbs.numericValue, carbs.rawUnit);
    const fg = toGrams(totalFat.numericValue, totalFat.rawUnit);
    if (pg !== null && cg !== null && fg !== null) {
      const macroSum = pg + cg + fg;
      if (macroSum > 105) {
        crossWarnings.push(`Protein + Carbs + Total Fat (${macroSum.toFixed(1)} g) exceeds 105 g per 100 g. This indicates a likely OCR reading error or printing issue.`);
      }
      if (energy && energy.numericValue !== null && (energy.rawUnit === 'kcal' || energy.rawUnit === '')) {
        const expectedKcal = 4 * pg + 4 * cg + 9 * fg;
        if (expectedKcal > 20) {
          const diffPct = Math.abs(energy.numericValue - expectedKcal) / expectedKcal;
          if (diffPct > 0.35) {
            if (energy.status === 'green') {
              energy.status = 'yellow';
              energy.resultLabel = 'NEEDS REVIEW';
              energy.validationType = 'OCR Mistake Check';
              energy.explanation = `Declared energy (${energy.numericValue} kcal) differs notably from the ~${Math.round(expectedKcal)} kcal estimated from protein, carbs, and fat.`;
            }
            energy.checks.push(`Atwater energy check: 4×${pg}P + 4×${cg}C + 9×${fg}F ≈ ${Math.round(expectedKcal)} kcal vs ${energy.numericValue} kcal (${Math.round(diffPct * 100)}% difference).`);
            crossWarnings.push(`Energy gap: label shows ${energy.numericValue} kcal vs ~${Math.round(expectedKcal)} kcal estimated from macros.`);
          } else {
            energy.checks.push(`Atwater energy check passed (~${Math.round(expectedKcal)} kcal estimated vs ${energy.numericValue} kcal declared).`);
          }
        }
      }
    }
  }

  // Always include all 10 standard nutrients (absent -> GREY "Not detected")
  const rows = CORE_NUTRIENTS.map((spec) => {
    if (parsedMap[spec.key]) return parsedMap[spec.key];
    return {
      id: spec.key,
      nutrient: spec.label,
      rawKey: spec.label,
      present: false,
      extractedValue: 'Not detected',
      numericValue: null,
      unit: spec.defaultUnit,
      rawUnit: '',
      basis: 'per 100 g',
      validationType: 'Not Detected',
      status: 'grey',
      resultLabel: 'NOT DETECTED',
      explanation: `${spec.label} was not detected in the uploaded image(s). Upload a clear photo of the full nutrition table to verify.`,
      checks: ['Not extracted from OCR or AI output. No value has been invented.'],
      suggestedFix: null,
      errorType: null,
    };
  }).concat(extraRows);

  // Include extra recognized specs like Cholesterol if present
  for (const spec of EXTRA_NUTRIENT_SPECS) {
    if (parsedMap[spec.key]) rows.push(parsedMap[spec.key]);
  }

  const declaredRows = rows.filter((r) => r.present);
  const validCount = declaredRows.filter((r) => r.status === 'green').length;
  const reviewCount = declaredRows.filter((r) => r.status === 'yellow').length;
  const invalidCount = declaredRows.filter((r) => r.status === 'red').length;
  const missingCount = rows.filter((r) => !r.present).length;

  return {
    rows,
    parsedMap,
    netWeightGrams,
    summary: {
      declaredTotal: declaredRows.length,
      valid: validCount,
      review: reviewCount,
      invalid: invalidCount,
      missing: missingCount,
      physicallyValidPct: declaredRows.length > 0
        ? Math.round(((declaredRows.length - invalidCount) / declaredRows.length) * 100)
        : null,
    },
    crossWarnings,
  };
}

/**
 * OCR error candidates for human Verify & Correct (never overwrites original OCR).
 */
export function buildOcrErrorCandidates(auditData = {}, nutritionValidation = null) {
  const candidates = [];
  const seen = new Set();

  const lowConf = auditData?.ocr_metadata?.low_confidence_lines || [];
  const imgNames = auditData?.image_names || [];
  lowConf.forEach((line, idx) => {
    const text = String(line?.text || '').trim();
    if (!text) return;
    const conf = typeof line?.confidence === 'number' ? Number(line.confidence) : null;
    const id = `lc_${idx}_${text.slice(0, 24)}`;
    if (seen.has(id)) return;
    seen.add(id);
    const panelNum = line?.panel || 1;
    const fileRef = line?.filename || imgNames[panelNum - 1] || imgNames[0] || `Panel ${panelNum}`;
    candidates.push({
      id,
      field: `OCR Line (Panel ${panelNum})`,
      originalValue: text,
      suggestedValue: '',
      confidence: conf !== null ? (conf <= 1 ? Math.round(conf * 1000) / 10 : Math.round(conf * 10) / 10) : null,
      errorType: conf !== null && conf < 50 ? 'Very Low OCR Confidence' : 'Low OCR Confidence',
      imageReference: fileRef,
    });
  });

  (nutritionValidation?.rows || []).forEach((row) => {
    if (row.present && row.errorType) {
      const id = `nutr_${row.id}`;
      if (seen.has(id)) return;
      seen.add(id);
      candidates.push({
        id,
        field: `Nutrition: ${row.nutrient}`,
        originalValue: row.extractedValue,
        suggestedValue: row.suggestedFix || '',
        confidence: auditData?.ocr_metadata?.average_confidence ?? null,
        errorType: row.errorType,
        imageReference: imgNames[0] || 'Nutrition panel image',
      });
    }
  });

  const reg = auditData?.parsed_label?.regulatory_details || auditData?.structured_inspection?.regulatory_details || {};
  const lic = String(reg.fssai_license_number || '').trim();
  if (isMeaningfulValue(lic)) {
    const digitsOnly = lic.replace(/\s+/g, '');
    if (!/^\d{14}$/.test(digitsOnly)) {
      const cleanedLic = digitsOnly.replace(/[Oo]/g, '0').replace(/[lI]/g, '1').replace(/[^0-9]/g, '');
      candidates.push({
        id: 'fssai_lic_format',
        field: 'FSSAI License Number',
        originalValue: lic,
        suggestedValue: cleanedLic.length === 14 ? cleanedLic : '',
        confidence: auditData?.ocr_metadata?.average_confidence ?? null,
        errorType: 'License Format Check (Expected 14 digits)',
        imageReference: imgNames[0] || 'Back / Principal Panel',
      });
    }
  }

  return candidates;
}

/**
 * Plain-English 7-point FSSAI vs Product Comparison Findings.
 * Every finding explains: what is printed, what FSSAI requires, whether compliant,
 * why it matters, what the consumer should understand, recommended action, and source.
 */
export function buildSimpleFssaiFindings(auditData = {}, nutritionValidation = null) {
  const comp = auditData?.compliance_result || {};
  const violations = Array.isArray(comp.violations) ? comp.violations : [];
  const pInfo = auditData?.parsed_label?.product_information || auditData?.structured_inspection?.product_information || {};
  const reg = auditData?.structured_inspection?.regulatory_details || auditData?.parsed_label?.regulatory_details || {};
  const dates = auditData?.structured_inspection?.dates_and_batch || auditData?.parsed_label?.manufacturing_and_expiry || {};
  const rawOcr = String(auditData?.raw_ocr_text || '');
  const ingredientsList = auditData?.ingredients_list || auditData?.structured_inspection?.ingredients_list || auditData?.parsed_label?.ingredients || [];
  const cv = auditData?.cv_objects || {};
  const vegDetected = Boolean(cv?.symbols?.veg_symbol?.detected || reg?.veg_logo_detected || reg?.is_vegetarian === true);
  const nonVegDetected = Boolean(cv?.symbols?.non_veg_symbol?.detected || reg?.non_veg_logo_detected);
  const fssaiLic = isMeaningfulValue(reg?.fssai_license_number) ? String(reg.fssai_license_number).trim() : null;
  const lic14Valid = fssaiLic ? /^\d{14}$/.test(fssaiLic.replace(/\s+/g, '')) : false;
  const netQty = isMeaningfulValue(pInfo?.net_quantity) ? String(pInfo.net_quantity).trim() : null;
  const mfg = isMeaningfulValue(dates?.manufacturing_date || dates?.date_of_manufacture) ? (dates?.manufacturing_date || dates?.date_of_manufacture) : null;
  const exp = isMeaningfulValue(dates?.expiry_date || dates?.best_before) ? (dates?.expiry_date || dates?.best_before) : null;
  const batch = isMeaningfulValue(dates?.batch_number || reg?.batch_number) ? (dates?.batch_number || reg?.batch_number) : null;
  const prodName = isMeaningfulValue(pInfo?.product_name) ? pInfo.product_name : null;

  const findV = (rx) => violations.find((v) => rx.test(`${v?.issue || ''} ${v?.clause || ''}`));

  // 1. FSSAI License Number
  const licV = findV(/license|licence|fssai\s*no|14[-\s]*digit/i);
  const licFinding = {
    id: 'fssai-license',
    title: 'FSSAI License Number',
    status: licV ? 'red' : fssaiLic ? (lic14Valid ? 'green' : 'yellow') : 'yellow',
    badge: licV ? 'Verified Violation' : fssaiLic ? (lic14Valid ? 'Compliant / Declared' : 'Needs Review') : 'Not Detected / Unverified',
    productDeclaration: fssaiLic ? `License number detected: ${fssaiLic}` : 'No FSSAI license number detected on the uploaded photo(s).',
    requirement: 'Applicable packaged food labels must display the FSSAI logo and the food business operator’s 14-digit license number.',
    isCompliant: licV ? 'No — flagged violation' : fssaiLic ? (lic14Valid ? 'Declared (format verified)' : 'Needs review (not 14 digits)') : 'Unverified',
    explanation: licV
      ? licV.issue
      : fssaiLic
      ? (lic14Valid
        ? 'The product displays a 14-digit FSSAI license number. Note: this check does not verify whether the license is currently active or renewed.'
        : 'The extracted text does not look like a standard 14-digit license number. A digit may have been missed or misread.')
      : 'The license number could not be read from the uploaded image(s). It may be printed on a different side of the pack.',
    consumerUnderstanding: 'An FSSAI license number identifies who is legally responsible for making or marketing the food. It does not by itself prove the license is active today.',
    recommendedAction: fssaiLic
      ? 'Check the 14-digit number on the official FSSAI FoSCoS portal (foscos.fssai.gov.in) if you want to confirm it is active.'
      : 'Take a clear photo of the back or side panel where the FSSAI logo is printed and scan again.',
    source: licV?.regulation_source || 'Food Safety and Standards (Labelling and Display) Regulations, 2020 — Reg. 5(4)(c) (fssai.gov.in)',
    learnMore: 'Under FSSAI labelling rules, the logo and 14-digit license number must be printed clearly on the label so consumers and inspectors can trace the food business operator.',
  };

  // 2. Ingredient List
  const ingV = findV(/ingredient|additive|ins\b|color|preservative/i);
  const ingFinding = {
    id: 'ingredients',
    title: 'List of Ingredients',
    status: ingV ? 'red' : ingredientsList.length > 0 ? 'green' : 'yellow',
    badge: ingV ? 'Verified Violation' : ingredientsList.length > 0 ? 'Compliant / Declared' : 'Needs Review / Unverified',
    productDeclaration: ingredientsList.length > 0
      ? `${ingredientsList.length} ingredient(s) detected: ${ingredientsList.slice(0, 6).join(', ')}${ingredientsList.length > 6 ? '…' : ''}`
      : 'No ingredient list detected on the uploaded photo(s).',
    requirement: 'Packaged foods must list ingredients used in the product, generally in descending order of weight at the time of manufacture.',
    isCompliant: ingV ? 'No — flagged issue' : ingredientsList.length > 0 ? 'Declared' : 'Unverified',
    explanation: ingV
      ? ingV.issue
      : ingredientsList.length > 0
      ? 'An ingredient list was found on the label. Exact recipe weights cannot be verified from a photo alone.'
      : 'We could not find an ingredients section in the uploaded image(s).',
    consumerUnderstanding: 'Ingredients listed first usually make up the largest share of the food. This helps you spot main components and food additives.',
    recommendedAction: ingredientsList.length > 0
      ? 'Review the Ingredients tab to inspect each extracted ingredient and any detected INS additive codes.'
      : 'Upload a sharp photo of the ingredients panel to complete this check.',
    source: ingV?.regulation_source || 'Food Safety and Standards (Labelling and Display) Regulations, 2020 — Reg. 5(2) (fssai.gov.in)',
    learnMore: 'Single-ingredient foods are exempt from needing a separate ingredient list. Multi-ingredient foods must declare additives by functional class name and INS number or chemical name where required.',
  };

  // 3. Nutrition Information
  const ns = nutritionValidation?.summary || { declaredTotal: 0, invalid: 0, review: 0 };
  const nutrV = findV(/nutrit|sugar|sodium|fat|calorie|energy/i);
  const nutrFinding = {
    id: 'nutrition',
    title: 'Nutrition Information Panel',
    status: nutrV || ns.invalid > 0 ? 'red' : ns.declaredTotal > 0 ? (ns.review > 0 ? 'yellow' : 'green') : 'grey',
    badge: ns.invalid > 0 ? 'Invalid Value (Check OCR)' : nutrV ? 'Verified Violation' : ns.declaredTotal > 0 ? (ns.review > 0 ? 'Needs Review' : 'Compliant / Declared') : 'Not Detected',
    productDeclaration: ns.declaredTotal > 0
      ? `${ns.declaredTotal} nutrition row(s) detected (${ns.valid} valid, ${ns.review} needs review, ${ns.invalid} invalid math).`
      : 'No nutrition facts table detected on the uploaded image(s).',
    requirement: 'Most pre-packaged foods must declare energy, protein, carbohydrate, total sugars, added sugars, total fat, saturated fat, trans fat, and sodium (per 100 g/100 ml or per serving, as applicable).',
    isCompliant: ns.invalid > 0 ? 'Needs verification (invalid math)' : nutrV ? 'No — flagged issue' : ns.declaredTotal > 0 ? 'Declared' : 'Not detected',
    explanation: ns.invalid > 0
      ? 'One or more extracted numbers failed a basic mathematical rule (for example, exceeding 100 g per 100 g). This is often an OCR decimal error, not automatically a legal violation.'
      : nutrV
      ? nutrV.issue
      : ns.declaredTotal > 0
      ? 'Nutrition values were extracted and look mathematically consistent. Check whether all required nutrients are readable.'
      : 'No nutrition table was captured in this scan.',
    consumerUnderstanding: 'Always double-check extreme numbers directly against the physical package before concluding a product is mislabelled.',
    recommendedAction: ns.invalid > 0
      ? 'Open the OCR Verification tab to compare the flagged value with your photo and save a verified correction.'
      : ns.declaredTotal > 0
      ? 'Open the Nutrition tab to review each nutrient and check whether any values are missing or high.'
      : 'Upload a clear, flat photo of the nutrition information table.',
    source: nutrV?.regulation_source || 'Food Safety and Standards (Labelling and Display) Regulations, 2020 — Reg. 5(3) (fssai.gov.in)',
    learnMore: 'Certain foods (such as raw unprocessed produce or single-ingredient spices) may have exemptions. Mathematical validation checks physical consistency only and does not invent legal upper limits.',
  };

  // 4. Veg / Non-Veg Symbol
  const vegV = findV(/veg|non-veg|brown\s*triangle|green\s*circle/i);
  const vegFinding = {
    id: 'veg-symbol',
    title: 'Vegetarian / Non-Vegetarian Symbol',
    status: vegV ? 'red' : (vegDetected || nonVegDetected) ? 'green' : 'yellow',
    badge: vegV ? 'Verified Violation' : (vegDetected || nonVegDetected) ? 'Compliant / Detected' : 'Needs Review',
    productDeclaration: vegDetected ? 'Green Vegetarian symbol detected.' : nonVegDetected ? 'Brown Non-Vegetarian symbol detected.' : 'Symbol not detected on the uploaded photo(s).',
    requirement: 'Every package of vegetarian food must show a green filled circle inside a green square; non-vegetarian food must show a brown filled triangle inside a brown square.',
    isCompliant: vegV ? 'No — flagged issue' : (vegDetected || nonVegDetected) ? 'Yes — emblem detected' : 'Unverified',
    explanation: vegV
      ? vegV.issue
      : (vegDetected || nonVegDetected)
      ? 'The required dietary colour symbol was visually detected on the packaging.'
      : 'No dietary emblem was spotted in the uploaded angle. It may be on the front panel or obscured by glare.',
    consumerUnderstanding: 'This visual symbol lets shoppers quickly identify vegetarian vs non-vegetarian products without reading every ingredient.',
    recommendedAction: (vegDetected || nonVegDetected)
      ? 'No action needed if the colour matches the declared ingredients.'
      : 'Upload a well-lit photo of the front panel to verify the symbol.',
    source: 'Food Safety and Standards (Labelling and Display) Regulations, 2020 — Reg. 5(4)(b) (fssai.gov.in)',
    learnMore: 'FSSAI updated the non-vegetarian mark from a brown circle to a brown triangle inside a brown square to assist colour-blind consumers.',
  };

  // 5. Net Quantity & Product Identity
  const qtyV = findV(/net\s*qty|net\s*quantity|net\s*weight|legal\s*metrology/i);
  const qtyFinding = {
    id: 'net-quantity',
    title: 'Product Name & Net Quantity',
    status: qtyV ? 'red' : (prodName && netQty) ? 'green' : 'yellow',
    badge: qtyV ? 'Verified Violation' : (prodName && netQty) ? 'Compliant / Declared' : 'Needs Review',
    productDeclaration: `Product: ${prodName || 'Not detected'} • Net Qty: ${netQty || 'Not detected'}`,
    requirement: 'The true name of the food and its net quantity by weight, volume, or count must be displayed on the label.',
    isCompliant: qtyV ? 'No — flagged issue' : (prodName && netQty) ? 'Declared' : 'Unverified',
    explanation: qtyV
      ? qtyV.issue
      : (prodName && netQty)
      ? 'Both the product name and net quantity were extracted.'
      : 'One or both of these fields were not clearly readable in the uploaded image(s).',
    consumerUnderstanding: 'Net quantity tells you the actual weight or volume of food inside (excluding packaging) so you can compare value fairly.',
    recommendedAction: (prodName && netQty)
      ? 'Confirm the unit (g, kg, ml, L) matches what is printed on the pack.'
      : 'Scan the front principal display panel where the product name and net weight appear.',
    source: 'FSS (Labelling & Display) Regulations, 2020 — Reg. 5(1) & 5(8); Legal Metrology (Packaged Commodities) Rules, 2011',
    learnMore: 'Under Legal Metrology rules, net quantity must use standard metric units (g, kg, ml, L, or number of pieces).',
  };

  // 6. Date Marking & Batch Number
  const dateV = findV(/expiry|best\s*before|manufactur|pkd|batch|lot/i);
  const dateFound = [mfg && `MFG: ${mfg}`, exp && `Exp/Best Before: ${exp}`, batch && `Batch: ${batch}`].filter(Boolean);
  const dateFinding = {
    id: 'dates-batch',
    title: 'Manufacturing Date, Expiry & Batch Number',
    status: dateV ? 'red' : (mfg && exp && batch) ? 'green' : 'yellow',
    badge: dateV ? 'Verified Violation' : (mfg && exp && batch) ? 'Compliant / Declared' : 'Needs Review',
    productDeclaration: dateFound.length > 0 ? dateFound.join(' • ') : 'No date/batch stamps detected on uploaded photo(s).',
    requirement: 'Labels must display date of manufacture/packaging, expiry or "Use by" / "Best before" marking, and a batch/lot identification number.',
    isCompliant: dateV ? 'No — flagged issue' : (mfg && exp && batch) ? 'Declared' : 'Unverified',
    explanation: dateV
      ? dateV.issue
      : (mfg && exp && batch)
      ? 'Date and batch details were extracted from the label.'
      : 'Inkjet-printed dates and batch codes are frequently placed on seams or side flaps and may not appear in one photo.',
    consumerUnderstanding: 'These codes tell you whether the food is still safe/fresh to consume and help authorities trace a specific batch during recalls.',
    recommendedAction: (mfg && exp && batch)
      ? 'Verify the expiry date has not passed before eating the product.'
      : 'Take a close-up photo of the stamped date/batch area on the flap, lid, or seam.',
    source: 'Food Safety and Standards (Labelling and Display) Regulations, 2020 — Reg. 5(9) & 5(10) (fssai.gov.in)',
    learnMore: 'If a product has a shelf life of more than 3 months, month and year may be declared; shorter shelf-life foods generally require day, month, and year.',
  };

  // Suppress unused variable lint if rawOcr used later
  void rawOcr;

  return [licFinding, ingFinding, nutrFinding, vegFinding, qtyFinding, dateFinding];
}

/**
 * Ingredients & Additives table data with INS detection and unverified markers.
 */
export function buildIngredientFindings(auditData = {}) {
  const geminiIngs = Array.isArray(auditData?.gemini_analysis?.ingredients)
    ? auditData.gemini_analysis.ingredients
    : [];
  const rawList = (auditData?.ingredients_list && auditData.ingredients_list.length > 0)
    ? auditData.ingredients_list
    : (auditData?.structured_inspection?.ingredients_list && auditData.structured_inspection.ingredients_list.length > 0)
    ? auditData.structured_inspection.ingredients_list
    : (auditData?.parsed_label?.ingredients || []);
  const compAdditives = Array.isArray(auditData?.compliance_result?.additives_analysis)
    ? auditData.compliance_result.additives_analysis
    : [];
  const category = auditData?.parsed_label?.product_information?.food_category
    || auditData?.structured_inspection?.product_information?.food_category
    || 'Category not verified';

  const matchAdditive = (name) =>
    compAdditives.find((a) => name && (name.toLowerCase().includes(String(a?.ins_code || '').toLowerCase()) || name.toLowerCase().includes(String(a?.additive_name || '').toLowerCase())));

  if (geminiIngs.length > 0) {
    return geminiIngs.map((it, idx) => {
      const name = String(it?.name || '').trim() || `Ingredient ${idx + 1}`;
      const insMatch = name.match(/INS\s*([0-9]{3,4}[a-z\(\)iv]*)/i);
      const addMeta = matchAdditive(name);
      const isAdditive = Boolean(insMatch || addMeta || /additive|preservative|color|colour|sweetener|emulsifier|stabilizer|acidity|flavour/i.test(String(it?.category || '')));
      const risk = String(it?.risk_level || '').toLowerCase();
      const verifiedPermission = addMeta?.is_permitted === true
        ? 'Permitted under FSSAI standards'
        : addMeta?.is_permitted === false
        ? 'Restricted / check category limit'
        : (isAdditive ? 'Needs category verification' : 'Common food ingredient (unverified ratio)');

      return {
        id: `ing_${idx}`,
        name,
        insCode: insMatch ? `INS ${insMatch[1]}` : (addMeta?.ins_code || null),
        purpose: addMeta?.functional_class || it?.category || 'Food ingredient',
        permission: verifiedPermission,
        categoryApplicability: category,
        explanation: it?.explanation || 'Extracted from label. Check manufacturer specs if you have dietary restrictions.',
        source: it?.source_text ? `Label text: “${it.source_text}”` : 'Extracted via Gemini + PaddleOCR',
        status: addMeta?.is_permitted === false || risk === 'high' ? 'red' : (isAdditive || risk === 'medium' ? 'yellow' : 'green'),
        isUnverified: !addMeta && isAdditive,
      };
    });
  }

  return rawList.map((rawName, idx) => {
    const name = String(rawName || '').trim();
    const insMatch = name.match(/INS\s*([0-9]{3,4}[a-z\(\)iv]*)/i);
    const addMeta = matchAdditive(name);
    const isAdditive = Boolean(insMatch || addMeta);
    return {
      id: `raw_ing_${idx}`,
      name,
      insCode: insMatch ? `INS ${insMatch[1]}` : (addMeta?.ins_code || null),
      purpose: addMeta?.functional_class || (isAdditive ? 'Food Additive (class not confirmed)' : 'Primary Food Ingredient'),
      permission: addMeta?.is_permitted === true
        ? 'Permitted under FSSAI standards'
        : addMeta?.is_permitted === false
        ? 'Restricted / needs regulatory review'
        : 'Unverified — check FSSAI Food Additives Schedule',
      categoryApplicability: category,
      explanation: isAdditive
        ? 'Additive code detected on the label. Confirm its permitted limit for this specific food category.'
        : 'Listed as an ingredient on the label. Exact proportion is not verified from packaging OCR.',
      source: 'Extracted from OCR text (no AI risk grading attached)',
      status: addMeta?.is_permitted === false ? 'red' : 'yellow',
      isUnverified: true,
    };
  });
}

/**
 * 12-item Packaging Compliance Checklist strictly grounded in real scan text.
 */
export function buildPackagingChecklist(auditData = {}, nutritionValidation = null) {
  const pInfo = auditData?.parsed_label?.product_information || auditData?.structured_inspection?.product_information || {};
  const reg = auditData?.structured_inspection?.regulatory_details || auditData?.parsed_label?.regulatory_details || {};
  const dates = auditData?.structured_inspection?.dates_and_batch || auditData?.parsed_label?.manufacturing_and_expiry || {};
  const cv = auditData?.cv_objects || {};
  const rawOcr = String(auditData?.raw_ocr_text || '');
  const ingredientsList = auditData?.ingredients_list || auditData?.structured_inspection?.ingredients_list || auditData?.parsed_label?.ingredients || [];

  const prodName = isMeaningfulValue(pInfo?.product_name) ? pInfo.product_name : null;
  const manufacturer = isMeaningfulValue(pInfo?.manufacturer_name || pInfo?.brand_name) ? (pInfo?.manufacturer_name || pInfo?.brand_name) : null;
  const netQty = isMeaningfulValue(pInfo?.net_quantity) ? pInfo.net_quantity : null;
  const fssaiLic = isMeaningfulValue(reg?.fssai_license_number) ? String(reg.fssai_license_number).trim() : null;
  const lic14 = fssaiLic ? /^\d{14}$/.test(fssaiLic.replace(/\s+/g, '')) : false;
  const veg = Boolean(cv?.symbols?.veg_symbol?.detected || reg?.veg_logo_detected || reg?.is_vegetarian === true);
  const nonVeg = Boolean(cv?.symbols?.non_veg_symbol?.detected || reg?.non_veg_logo_detected);
  const batch = isMeaningfulValue(dates?.batch_number || reg?.batch_number) ? (dates?.batch_number || reg?.batch_number) : null;
  const mfg = isMeaningfulValue(dates?.manufacturing_date || dates?.date_of_manufacture) ? (dates?.manufacturing_date || dates?.date_of_manufacture) : null;
  const exp = isMeaningfulValue(dates?.expiry_date || dates?.best_before) ? (dates?.expiry_date || dates?.best_before) : null;
  const barcode = isMeaningfulValue(cv?.barcodes?.barcode_value || reg?.barcode_value) ? (cv?.barcodes?.barcode_value || reg?.barcode_value) : null;

  const hasCareDetails = /(customer\s*care|consumer\s*care|toll\s*free|helpline|feedback|1800[-\s]?\d{3}|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i.test(rawOcr);
  const hasOriginOrStorage = /(store\s+in|keep\s+away|cool\s+and\s+dry|country\s+of\s+origin|made\s+in)/i.test(rawOcr);
  const nutrCount = nutritionValidation?.summary?.declaredTotal || 0;

  return [
    { id: 'name', label: 'Product Name', detected: prodName, status: prodName ? 'green' : 'grey', explanation: prodName ? 'Product name was extracted from the label.' : 'Not detected on uploaded image(s). Scan the front panel.' },
    { id: 'ingredients', label: 'Ingredient List', detected: ingredientsList.length > 0 ? `${ingredientsList.length} item(s) listed` : null, status: ingredientsList.length > 0 ? 'green' : 'yellow', explanation: ingredientsList.length > 0 ? 'Ingredient declaration found.' : 'Not detected. Upload a clear photo of the ingredients panel.' },
    { id: 'nutrition', label: 'Nutrition Information', detected: nutrCount > 0 ? `${nutrCount} nutrient(s) found` : null, status: (nutritionValidation?.summary?.invalid || 0) > 0 ? 'red' : nutrCount > 0 ? 'green' : 'yellow', explanation: (nutritionValidation?.summary?.invalid || 0) > 0 ? 'Found, but contains invalid math value(s) needing verification.' : nutrCount > 0 ? 'Nutrition facts table detected.' : 'Not detected. Upload the nutrition facts panel.' },
    { id: 'net-qty', label: 'Net Quantity', detected: netQty, status: netQty ? 'green' : 'yellow', explanation: netQty ? 'Net quantity/weight found.' : 'Not detected. Check the front display panel.' },
    { id: 'manufacturer', label: 'Manufacturer Details', detected: manufacturer, status: manufacturer ? 'green' : 'yellow', explanation: manufacturer ? 'Brand/manufacturer name extracted. Full postal address should be verified visually.' : 'Not detected on uploaded photo(s).' },
    { id: 'fssai', label: 'FSSAI Logo & License Number', detected: fssaiLic, status: fssaiLic ? (lic14 ? 'green' : 'yellow') : 'yellow', explanation: fssaiLic ? (lic14 ? '14-digit license format detected (check FoSCoS for active status).' : 'Detected text is not 14 digits — verify visually.') : 'Not detected on uploaded photo(s).' },
    { id: 'veg-symbol', label: 'Veg / Non-Veg Symbol', detected: veg ? 'Vegetarian (green)' : nonVeg ? 'Non-Vegetarian (brown)' : null, status: (veg || nonVeg) ? 'green' : 'yellow', explanation: (veg || nonVeg) ? 'Dietary colour symbol detected.' : 'Not spotted on uploaded panel(s).' },
    { id: 'batch', label: 'Batch Number', detected: batch, status: batch ? 'green' : 'yellow', explanation: batch ? 'Batch/lot code extracted.' : 'Not detected — often stamped on flaps or seams.' },
    { id: 'mfg', label: 'Manufacturing Date', detected: mfg, status: mfg ? 'green' : 'yellow', explanation: mfg ? 'Manufacturing / packing date detected.' : 'Not detected — check stamped date area.' },
    { id: 'exp', label: 'Expiry / Best-Before Date', detected: exp, status: exp ? 'green' : 'yellow', explanation: exp ? 'Expiry / best-before marking extracted.' : 'Not detected — check stamped date area.' },
    { id: 'care', label: 'Consumer Care Details', detected: hasCareDetails ? 'Mentioned in label text' : null, status: hasCareDetails ? 'green' : 'grey', explanation: hasCareDetails ? 'Phone, email, or customer care wording found in OCR text.' : 'No helpline/email wording detected in extracted text.' },
    { id: 'other', label: 'Other Declarations (Barcode / Storage / Origin)', detected: [barcode && `Barcode: ${barcode}`, hasOriginOrStorage && 'Storage/Origin text'].filter(Boolean).join(' • ') || null, status: (barcode || hasOriginOrStorage) ? 'green' : 'grey', explanation: (barcode || hasOriginOrStorage) ? 'Additional packaging markers detected.' : 'No barcode or storage/origin wording detected on uploaded photo(s).' },
  ];
}

/**
 * General Health Observations — explicitly NOT legal FSSAI rules.
 */
export function buildHealthObservations(auditData = {}, nutritionValidation = null) {
  const map = nutritionValidation?.parsedMap || {};
  const sugarRow = map.total_sugar || map.added_sugar;
  const sodiumRow = map.sodium;
  const satFatRow = map.saturated_fat;
  const ingredients = buildIngredientFindings(auditData);
  const additives = ingredients.filter((i) => i.insCode || i.isUnverified);
  const health = auditData?.health_report || {};

  const getNum = (row, unitType) => {
    if (!row || !row.present || row.numericValue === null || row.status === 'red') return null;
    return unitType === 'mg' ? toMilligrams(row.numericValue, row.rawUnit) : toGrams(row.numericValue, row.rawUnit);
  };

  const sugarG = getNum(sugarRow, 'g');
  const sodiumMg = getNum(sodiumRow, 'mg');
  const satFatG = getNum(satFatRow, 'g');

  return {
    sugar: {
      title: 'Sugar Observation',
      value: sugarRow?.present ? sugarRow.extractedValue : 'Not detected',
      status: sugarRow?.status === 'red' ? 'red' : sugarG === null ? 'grey' : sugarG > 22.5 ? 'yellow' : 'green',
      text: sugarRow?.status === 'red'
        ? 'Sugar reading failed mathematical validation — verify the label before evaluating health impact.'
        : sugarG === null
        ? 'No sugar value available to review.'
        : sugarG > 22.5
        ? 'This product contains relatively high sugar per 100 g. Frequent large portions may increase added sugar intake.'
        : 'Sugar level is below common high-sugar reference cut-offs (22.5 g/100 g, general nutrition guidance).',
    },
    sodium: {
      title: 'Sodium Observation',
      value: sodiumRow?.present ? sodiumRow.extractedValue : 'Not detected',
      status: sodiumRow?.status === 'red' ? 'red' : sodiumMg === null ? 'grey' : sodiumMg > 600 ? 'yellow' : 'green',
      text: sodiumRow?.status === 'red'
        ? 'Sodium reading failed mathematical validation — verify the label first.'
        : sodiumMg === null
        ? 'No sodium value available to review.'
        : sodiumMg > 600
        ? 'This product contains relatively high sodium per 100 g. People monitoring blood pressure should check portion sizes.'
        : 'Sodium level is moderate or low relative to common front-of-pack caution levels (600 mg/100 g).',
    },
    satFat: {
      title: 'Saturated Fat Observation',
      value: satFatRow?.present ? satFatRow.extractedValue : 'Not detected',
      status: satFatRow?.status === 'red' ? 'red' : satFatG === null ? 'grey' : satFatG > 5 ? 'yellow' : 'green',
      text: satFatRow?.status === 'red'
        ? 'Saturated fat reading failed mathematical validation — verify the label first.'
        : satFatG === null
        ? 'No saturated fat value available to review.'
        : satFatG > 5
        ? 'Contains relatively high saturated fat per 100 g (above common 5 g/100 g guidance). Enjoy in balanced amounts.'
        : 'Saturated fat level is within moderate/low guidance range.',
    },
    additivesCount: additives.length,
    additivesList: additives,
    aiExplanation: auditData?.gemini_analysis?.explanation || null,
    aiWarnings: Array.isArray(auditData?.gemini_analysis?.warnings) ? auditData.gemini_analysis.warnings : [],
    demographicAlerts: Array.isArray(health?.demographic_alerts) ? health.demographic_alerts : [],
  };
}
