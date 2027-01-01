/**
 * frontend/src/lib/sugarClaimsVerifier.js
 * ==============================================================================
 * Focused Front & Back Package Sugar & Sweetener Claims Verification engine.
 *
 * Grounded in FSSAI (Advertising and Claims) Regulations, 2018:
 *   - Sugar Free / Zero Sugar: Schedule I — Total sugars <= 0.5 g per 100 g/ml.
 *   - No Added Sugar: Regulation 6 — No added sugars or sweetening ingredients;
 *     must carry "CONTAINS NATURALLY OCCURRING SUGARS" when natural sugars exist.
 *   - Artificial sweeteners / Polyols: FSS (Labelling and Display) Reg., 2020
 *     mandatory declaration box requirements.
 *   - No Refined Sugar / Naturally Sweetened / Unsweetened: Unstandardized or
 *     ingredient-based claims checked honestly without inventing legal caps.
 *
 * ZERO fabrication: reads only existing uploaded OCR text, ingredients list,
 * Gemini sweetener output, and nutrition table.
 * ==============================================================================
 */

import { isMeaningfulValue, parseNutrientReading } from './nutritionValidator.js';

// Front-package claims to detect (ordered specifically to prevent shadowing)
const CLAIM_SPECS = [
  {
    id: 'no_added_sugar',
    label: 'No Added Sugar',
    patterns: [
      /\bno\s+added\s+sugars?\b/i,
      /\bwithout\s+added\s+sugars?\b/i,
      /\bzero\s+added\s+sugars?\b/i,
      /\b0\s*%\s*added\s+sugars?\b/i,
      /\bno\s+sugar\s+added\b/i,
    ],
  },
  {
    id: 'no_refined_sugar',
    label: 'No Refined Sugar',
    patterns: [
      /\bno\s+refined\s+sugars?\b/i,
      /\brefined\s+sugar[\s-]*free\b/i,
      /\bzero\s+refined\s+sugars?\b/i,
      /\bwithout\s+refined\s+sugars?\b/i,
    ],
  },
  {
    id: 'zero_sugar',
    label: 'Zero Sugar',
    patterns: [
      /\bzero\s+sugars?\b/i,
      /\b0\s*g?\s*sugar\b/i,
      /\b0\s*%\s*sugar\b/i,
    ],
  },
  {
    id: 'sugar_free',
    label: 'Sugar Free',
    patterns: [
      /\bsugar[\s-]*free\b/i,
      /\bfree\s+(?:of|from)\s+sugars?\b/i,
    ],
  },
  {
    id: 'naturally_sweetened',
    label: 'Naturally Sweetened',
    patterns: [
      /\bnaturally\s+sweetened\b/i,
      /\bsweetened\s+naturally\b/i,
      /\b100\s*%\s*naturally\s+sweetened\b/i,
    ],
  },
  {
    id: 'no_artificial_sweeteners',
    label: 'No Artificial Sweeteners',
    patterns: [
      /\bno\s+artificial\s+sweeteners?\b/i,
      /\bwithout\s+artificial\s+sweeteners?\b/i,
      /\bartificial\s+sweetener[\s-]*free\b/i,
      /\bfree\s+(?:of|from)\s+artificial\s+sweeteners?\b/i,
    ],
  },
  {
    id: 'unsweetened',
    label: 'Unsweetened',
    patterns: [/\bunsweetened\b/i],
  },
];

// Sweetener & sugar ingredient dictionary (multi-word & INS patterns matched safely)
// group: 'sugar' | 'natural_sugar' | 'artificial' | 'natural_alt' | 'polyol'
const SWEETENER_SPECS = [
  // Sugar & sugar-containing ingredients (refined / syrups / monosaccharides)
  { id: 'hfcs', name: 'High Fructose Corn Syrup', group: 'sugar', refined: true, patterns: [/\bhigh[\s-]*fructose\s+corn\s+syrup\b/i, /\bhfcs\b/i] },
  { id: 'invert_sugar', name: 'Invert Sugar', group: 'sugar', refined: true, patterns: [/\binvert(?:ed)?\s+sugar(?:\s+syrup)?\b/i] },
  { id: 'corn_syrup', name: 'Corn Syrup', group: 'sugar', refined: true, patterns: [/\bcorn\s+syrup\b/i] },
  { id: 'glucose_syrup', name: 'Glucose Syrup', group: 'sugar', refined: true, patterns: [/\bglucose\s+syrup\b/i, /\bliquid\s+glucose\b/i] },
  { id: 'brown_sugar', name: 'Brown Sugar', group: 'sugar', refined: true, patterns: [/\bbrown\s+sugar\b/i] },
  { id: 'icing_sugar', name: 'Icing Sugar', group: 'sugar', refined: true, patterns: [/\bicing\s+sugar\b/i, /\bpowdered\s+sugar\b/i] },
  { id: 'caster_sugar', name: 'Caster Sugar', group: 'sugar', refined: true, patterns: [/\bcaster\s+sugar\b/i] },
  { id: 'cane_sugar', name: 'Cane Sugar', group: 'sugar', refined: true, patterns: [/\bcane\s+sugar\b/i] },
  { id: 'refined_sugar', name: 'Refined Sugar', group: 'sugar', refined: true, patterns: [/\brefined\s+(?:white\s+)?sugar\b/i, /\bwhite\s+sugar\b/i] },
  { id: 'sucrose', name: 'Sucrose', group: 'sugar', refined: true, patterns: [/\bsucrose\b/i] },
  { id: 'glucose', name: 'Glucose', group: 'sugar', refined: true, patterns: [/\bglucose\b(?!\s+syrup)/i] },
  { id: 'fructose', name: 'Fructose', group: 'sugar', refined: true, patterns: [/\bfructose\b/i] },
  { id: 'dextrose', name: 'Dextrose', group: 'sugar', refined: true, patterns: [/\bdextrose\b/i] },
  { id: 'maltose', name: 'Maltose', group: 'sugar', refined: true, patterns: [/\bmaltose\b/i] },
  { id: 'generic_sugar', name: 'Sugar', group: 'sugar', refined: true, patterns: [/\bsugar\b/i] },

  // Unrefined / natural sugar-containing sweetening ingredients
  { id: 'date_syrup', name: 'Date Syrup / Paste', group: 'natural_sugar', refined: false, patterns: [/\bdate\s+(?:syrup|paste|sugar|concentrate)\b/i] },
  { id: 'maple_syrup', name: 'Maple Syrup', group: 'natural_sugar', refined: false, patterns: [/\bmaple\s+syrup\b/i] },
  { id: 'rice_syrup', name: 'Rice Syrup', group: 'natural_sugar', refined: false, patterns: [/\brice\s+(?:malt\s+)?syrup\b/i] },
  { id: 'agave', name: 'Agave Syrup', group: 'natural_sugar', refined: false, patterns: [/\bagave(?:\s+(?:nectar|syrup))?\b/i] },
  { id: 'coconut_sugar', name: 'Coconut Sugar', group: 'natural_sugar', refined: false, patterns: [/\bcoconut\s+(?:blossom\s+)?sugar\b/i] },
  { id: 'palm_sugar', name: 'Palm Sugar / Jaggery', group: 'natural_sugar', refined: false, patterns: [/\bpalm\s+(?:sugar|jaggery)\b/i] },
  { id: 'raw_sugar', name: 'Raw / Demerara Sugar', group: 'natural_sugar', refined: false, patterns: [/\b(?:raw|demerara|muscovado|turbinado)\s+sugar\b/i] },
  { id: 'fruit_concentrate', name: 'Fruit Juice Concentrate', group: 'natural_sugar', refined: false, patterns: [/\b(?:apple|grape|orange|mango|fruit)\s+juice\s+concentrate\b/i, /\bconcentrated\s+fruit\s+juice\b/i] },
  { id: 'honey', name: 'Honey', group: 'natural_sugar', refined: false, patterns: [/\bhoney\b/i] },
  { id: 'jaggery', name: 'Jaggery', group: 'natural_sugar', refined: false, patterns: [/\bjaggery\b/i, /\bgur\b/i] },
  { id: 'molasses', name: 'Molasses', group: 'natural_sugar', refined: false, patterns: [/\bmolasses\b/i, /\btreacle\b/i] },

  // Artificial / non-nutritive sweeteners
  { id: 'acesulfame_k', name: 'Acesulfame Potassium', group: 'artificial', refined: false, ins: 'INS 950', patterns: [/\bacesulfame[\s-]*(?:potassium|k)\b/i, /\bace[\s-]*k\b/i, /\b(?:ins|e)\s*950\b/i] },
  { id: 'aspartame', name: 'Aspartame', group: 'artificial', refined: false, ins: 'INS 951', patterns: [/\baspartame\b/i, /\b(?:ins|e)\s*951\b/i] },
  { id: 'cyclamate', name: 'Cyclamate', group: 'artificial', refined: false, ins: 'INS 952', patterns: [/\bcyclamate\b/i, /\b(?:ins|e)\s*952\b/i] },
  { id: 'saccharin', name: 'Saccharin', group: 'artificial', refined: false, ins: 'INS 954', patterns: [/\bsaccharin\b/i, /\b(?:ins|e)\s*954\b/i] },
  { id: 'sucralose', name: 'Sucralose', group: 'artificial', refined: false, ins: 'INS 955', patterns: [/\bsucralose\b/i, /\b(?:ins|e)\s*955\b/i] },
  { id: 'neotame', name: 'Neotame', group: 'artificial', refined: false, ins: 'INS 961', patterns: [/\bneotame\b/i, /\b(?:ins|e)\s*961\b/i] },
  { id: 'advantame', name: 'Advantame', group: 'artificial', refined: false, ins: 'INS 969', patterns: [/\badvantame\b/i, /\b(?:ins|e)\s*969\b/i] },

  // Plant-derived high-intensity sweeteners
  { id: 'stevia', name: 'Stevia', group: 'natural_alt', refined: false, ins: 'INS 960', patterns: [/\bstevia\b/i, /\bsteviol\s+glycosides?\b/i, /\breb(?:audi(?:o|a))?side\b/i, /\b(?:ins|e)\s*960[a-z]?\b/i] },
  { id: 'monk_fruit', name: 'Monk Fruit Extract', group: 'natural_alt', refined: false, patterns: [/\bmonk\s*fruit\b/i, /\bluo\s+han\s+guo\b/i] },
  { id: 'thaumatin', name: 'Thaumatin', group: 'natural_alt', refined: false, ins: 'INS 957', patterns: [/\bthaumatin\b/i, /\b(?:ins|e)\s*957\b/i] },

  // Sugar alcohols / polyols
  { id: 'erythritol', name: 'Erythritol', group: 'polyol', refined: false, ins: 'INS 968', patterns: [/\berythritol\b/i, /\b(?:ins|e)\s*968\b/i] },
  { id: 'xylitol', name: 'Xylitol', group: 'polyol', refined: false, ins: 'INS 967', patterns: [/\bxylitol\b/i, /\b(?:ins|e)\s*967\b/i] },
  { id: 'sorbitol', name: 'Sorbitol', group: 'polyol', refined: false, ins: 'INS 420', patterns: [/\bsorbitol\b/i, /\b(?:ins|e)\s*420\b/i] },
  { id: 'maltitol', name: 'Maltitol', group: 'polyol', refined: false, ins: 'INS 965', patterns: [/\bmaltitol\b/i, /\b(?:ins|e)\s*965\b/i] },
  { id: 'isomalt', name: 'Isomalt', group: 'polyol', refined: false, ins: 'INS 953', patterns: [/\bisomalt\b/i, /\b(?:ins|e)\s*953\b/i] },
  { id: 'mannitol', name: 'Mannitol', group: 'polyol', refined: false, ins: 'INS 421', patterns: [/\bmannitol\b/i, /\b(?:ins|e)\s*421\b/i] },
  { id: 'lactitol', name: 'Lactitol', group: 'polyol', refined: false, ins: 'INS 966', patterns: [/\blactitol\b/i, /\b(?:ins|e)\s*966\b/i] },
];

function splitOcrPanels(rawOcr = '', ocrMetadata = null) {
  const panelsFromMeta = Array.isArray(ocrMetadata?.panels)
    ? ocrMetadata.panels.filter((p) => typeof p?.text === 'string' && p.text.trim())
    : [];
  if (panelsFromMeta.length > 0) {
    return panelsFromMeta.map((p, i) => ({
      panel: p.panel || i + 1,
      filename: p.filename || `panel_${i + 1}`,
      text: p.text,
    }));
  }

  const raw = String(rawOcr || '');
  if (!raw.trim()) return [];
  const markerRx = /---\s*\[PACKAGING PANEL\s+(\d+):\s*([^\]]+)\]\s*---/gi;
  const matches = [...raw.matchAll(markerRx)];
  if (matches.length === 0) {
    return [{ panel: 1, filename: null, text: raw }];
  }

  const panels = [];
  for (let i = 0; i < matches.length; i += 1) {
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : raw.length;
    panels.push({
      panel: parseInt(matches[i][1], 10) || i + 1,
      filename: matches[i][2].trim(),
      text: raw.slice(start, end).trim(),
    });
  }
  return panels;
}

function extractIngredientsTextSnippet(rawOcr = '') {
  const text = String(rawOcr || '');
  const m = text.match(/\bingredients?\s*[:.-]?\s*([\s\S]{3,800}?)(?=(?:\bnutrition(?:al)?\s*(?:info|information|facts)|allergen|storage|store\s+in|best\s+before|mfg|exp|mrp|fssai|---\s*\[packaging|$))/i);
  return m ? m[1].trim() : '';
}

function parseBasisAmount(basisStr) {
  if (!isMeaningfulValue(basisStr)) return null;
  const m = String(basisStr).match(/(\d+(?:\.\d+)?)\s*(g|ml)\b/i);
  if (!m) return null;
  const amount = parseFloat(m[1]);
  const unit = m[2].toLowerCase() === 'ml' ? 'ml' : 'g';
  return Number.isFinite(amount) && amount > 0 ? { amount, unit } : null;
}

function formatG(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${Math.round(n * 100) / 100} g`;
}

function extractSugarNutrition(auditData = {}, netQuantity = '') {
  const rawTable = auditData?.nutrition_table
    || auditData?.structured_inspection?.nutrition_table
    || auditData?.parsed_label?.nutritional_information?.per_100g
    || auditData?.parsed_label?.nutrition_facts
    || {};
  const servingStr = auditData?.parsed_label?.nutrition_facts?.serving_basis
    || rawTable?.['Serving Size']
    || '';
  const isLiquid = /\b\d+(?:\.\d+)?\s*(ml|l)\b/i.test(`${netQuantity || ''} ${servingStr}`);
  const basisUnit = isLiquid ? 'ml' : 'g';
  const defaultBasis = `per 100 ${basisUnit}`;
  const declaredServing = parseBasisAmount(servingStr);

  const entries = Object.entries(rawTable).filter(([k, v]) => !/serving/i.test(k) && isMeaningfulValue(v));

  const readSugarField = (isAdded) => {
    const entry = entries.find(([k]) => (
      isAdded
        ? /added\s*sugar/i.test(k)
        : (/total\s*sugar|^sugars?$/i.test(k) || (!/added\s*sugar/i.test(k) && /\bsugar/i.test(k)))
    ));
    if (!entry) return { present: false, raw: null, normalizedG: null, basis: defaultBasis, wasConverted: false };

    const raw = String(entry[1]).trim();
    const parsed = parseNutrientReading(raw);
    let valG = parsed.numeric;
    if (valG !== null && parsed.unit === 'mg') valG = valG / 1000;
    if (valG !== null && parsed.unit === 'mcg') valG = valG / 1e6;

    const explicitlyPer100 = /\/\s*100\s*(?:g|ml)\b|\bper\s*100\s*(?:g|ml)\b/i.test(raw);
    const explicitlyPerServing = /serv/i.test(raw);
    const isPerServing = explicitlyPerServing || (declaredServing && declaredServing.amount !== 100 && !explicitlyPer100);

    let basis = defaultBasis;
    let wasConverted = false;
    if (valG !== null && isPerServing) {
      if (declaredServing && declaredServing.amount > 0 && declaredServing.amount !== 100) {
        valG = valG * (100 / declaredServing.amount);
        wasConverted = true;
      } else {
        basis = 'per serving';
      }
    }

    return {
      present: true,
      raw,
      normalizedG: valG,
      basis,
      wasConverted,
      uncertain: Boolean(parsed.ocrCharGlitch || valG === null),
    };
  };

  return {
    totalSugar: readSugarField(false),
    addedSugar: readSugarField(true),
    basisLabel: defaultBasis,
    basisUnit,
  };
}

function detectFrontClaims(auditData = {}, panels = []) {
  const found = [];
  const seen = new Set();

  // Structured claims from backend parser / vision inspection
  const structuredClaims = [
    ...(Array.isArray(auditData?.parsed_label?.claims) ? auditData.parsed_label.claims : []),
    ...(Array.isArray(auditData?.structured_inspection?.claims) ? auditData.structured_inspection.claims : []),
  ].filter((c) => isMeaningfulValue(c) && !/none\s+declared/i.test(String(c)));

  const scanTextForClaims = (text, sourceLabel) => {
    for (const spec of CLAIM_SPECS) {
      if (seen.has(spec.id)) continue;
      for (const rx of spec.patterns) {
        const m = String(text || '').match(rx);
        if (m) {
          seen.add(spec.id);
          found.push({
            id: spec.id,
            label: spec.label,
            matchedText: m[0].trim(),
            sourceLabel,
          });
          break;
        }
      }
    }
  };

  for (const c of structuredClaims) {
    scanTextForClaims(c, 'Extracted Claims');
  }
  for (const p of panels) {
    const label = p.filename ? `Panel ${p.panel} (${p.filename})` : `Panel ${p.panel}`;
    scanTextForClaims(p.text, label);
  }
  // Fallback scan of combined raw OCR text if panel split missed anything
  scanTextForClaims(auditData?.raw_ocr_text || '', 'Label OCR Text');

  return found;
}

function detectBackSweeteners(auditData = {}) {
  const listA = Array.isArray(auditData?.ingredients_list) ? auditData.ingredients_list : [];
  const listB = Array.isArray(auditData?.structured_inspection?.ingredients_list) ? auditData.structured_inspection.ingredients_list : [];
  const listC = Array.isArray(auditData?.parsed_label?.ingredients) ? auditData.parsed_label.ingredients : [];
  const geminiIngs = Array.isArray(auditData?.gemini_analysis?.ingredients)
    ? auditData.gemini_analysis.ingredients.map((x) => (typeof x === 'string' ? x : x?.name || ''))
    : [];
  const geminiSweeteners = Array.isArray(auditData?.gemini_analysis?.sweeteners)
    ? auditData.gemini_analysis.sweeteners
    : [];

  const hasStructuredIngredients = listA.length > 0 || listB.length > 0 || listC.length > 0 || geminiIngs.length > 0;
  const ingredientsSnippet = extractIngredientsTextSnippet(auditData?.raw_ocr_text || '');

  // Strictly avoid scanning front-pack claim lines as ingredients!
  const candidateTokens = [
    ...listA,
    ...listB,
    ...listC,
    ...geminiIngs,
    ...geminiSweeteners,
    ...(ingredientsSnippet ? [ingredientsSnippet] : []),
  ]
    .map((x) => String(x || '').trim())
    .filter((x) => isMeaningfulValue(x));

  // Scrub negated claim phrases so "No refined sugar" or "Sugar free" never triggers ingredient hits
  const cleanSnippet = (s) =>
    s.replace(/\b(?:no|without|zero|free\s+(?:of|from)|0%?)\s+(?:added\s+|refined\s+)?(?:artificial\s+)?(?:sugars?|sweeteners?)\b/gi, ' ')
      .replace(/\bsugar[\s-]*free\b/gi, ' ')
      .replace(/\b(?:total|added)\s+sugars?\b/gi, ' ');

  const detected = [];
  const seen = new Set();

  for (const token of candidateTokens) {
    const cleaned = cleanSnippet(token);
    // Keep track of matched spans within this token so specific names prevent generic "Sugar" double-hits
    let remaining = cleaned;

    for (const spec of SWEETENER_SPECS) {
      if (seen.has(spec.id)) continue;
      // Avoid matching generic "Sugar" when a specific sugar name already matched this same ingredient phrase
      if (spec.id === 'generic_sugar' && remaining !== cleaned && !/\bsugar\b/i.test(remaining)) {
        continue;
      }
      for (const rx of spec.patterns) {
        const m = remaining.match(rx);
        if (m) {
          seen.add(spec.id);
          detected.push({
            id: spec.id,
            name: spec.name,
            group: spec.group,
            refined: spec.refined,
            ins: spec.ins || null,
            matchedText: m[0].trim(),
          });
          // Mask matched substring so "Brown Sugar" / "Invert Sugar" / "Cane Sugar" don't also trigger generic "Sugar"
          remaining = remaining.replace(rx, ' ');
          break;
        }
      }
    }
  }

  return {
    hasIngredientsData: hasStructuredIngredients || Boolean(ingredientsSnippet),
    detected,
    refinedSugars: detected.filter((d) => d.group === 'sugar'),
    naturalSugars: detected.filter((d) => d.group === 'natural_sugar'),
    artificialSweeteners: detected.filter((d) => d.group === 'artificial'),
    naturalAltSweeteners: detected.filter((d) => d.group === 'natural_alt'),
    polyols: detected.filter((d) => d.group === 'polyol'),
  };
}

function joinNames(items) {
  return items.map((i) => (i.ins ? `${i.name} (${i.ins})` : i.name)).join(', ');
}

function verifyClaim(claim, sweetenerScan, sugarNutrition, rawOcr = '') {
  const {
    hasIngredientsData,
    refinedSugars,
    naturalSugars,
    artificialSweeteners,
    naturalAltSweeteners,
    polyols,
  } = sweetenerScan;
  const allAddedSugars = [...refinedSugars, ...naturalSugars];
  const allAltSweeteners = [...artificialSweeteners, ...naturalAltSweeteners, ...polyols];
  const { totalSugar, addedSugar, basisLabel } = sugarNutrition;
  const hasNaturalSugarStatement = /contains\s+naturally\s+occurring\s+sugars?/i.test(rawOcr);

  // Helper formatters
  const backNoneText = hasIngredientsData ? 'No sugar or sweetener ingredient detected' : 'Ingredient list not clearly detected';

  if (claim.id === 'sugar_free' || claim.id === 'zero_sugar') {
    const fssaiRule = `FSS (Advertising and Claims) Reg., 2018 — Schedule I: "${claim.label}" requires total sugars ≤ 0.5 g ${basisLabel}. Alternative sweeteners are allowed where permitted if declared in the mandatory label box.`;
    const sugarValOk = totalSugar.present && totalSugar.basis !== 'per serving' && totalSugar.normalizedG !== null && !totalSugar.uncertain;

    if (sugarValOk && totalSugar.normalizedG > 0.5) {
      return {
        ...claim,
        backEvidence: allAddedSugars.length > 0 ? `${joinNames(allAddedSugars)} detected` : `Total sugars ${formatG(totalSugar.normalizedG)} ${basisLabel}`,
        status: 'red',
        resultLabel: 'Contradicted',
        explanation: `Total sugar is ${formatG(totalSugar.normalizedG)} ${basisLabel}, which exceeds the 0.5 g ${basisLabel} limit for "${claim.label}".`,
        fssaiRule,
      };
    }
    if (allAddedSugars.length > 0) {
      return {
        ...claim,
        backEvidence: `${joinNames(allAddedSugars)} detected`,
        status: 'red',
        resultLabel: 'Sugar ingredient detected',
        explanation: `Added sugar ingredient (${joinNames(allAddedSugars)}) appears on the back label; verify total sugar against the 0.5 g ${basisLabel} limit.`,
        fssaiRule,
      };
    }
    if (sugarValOk && totalSugar.normalizedG <= 0.5) {
      const altNote = allAltSweeteners.length > 0 ? ` Alternative sweetener used: ${joinNames(allAltSweeteners)}.` : '';
      return {
        ...claim,
        backEvidence: allAltSweeteners.length > 0 ? `${joinNames(allAltSweeteners)} detected` : 'No sugar ingredient detected',
        status: 'green',
        resultLabel: allAltSweeteners.length > 0 ? 'Supported (sweetener used)' : 'Supported',
        explanation: `Total sugar is ${formatG(totalSugar.normalizedG)} ${basisLabel} (within the 0.5 g limit).${altNote}`,
        fssaiRule,
      };
    }
    if (allAltSweeteners.length > 0) {
      return {
        ...claim,
        backEvidence: `${joinNames(allAltSweeteners)} detected`,
        status: 'orange',
        resultLabel: 'Sweetener detected',
        explanation: `Alternative sweetener found (${joinNames(allAltSweeteners)}), which doesn't break a "${claim.label}" claim on its own — check that total sugar is ≤ 0.5 g ${basisLabel}.`,
        fssaiRule,
      };
    }
    return {
      ...claim,
      backEvidence: backNoneText,
      status: 'orange',
      resultLabel: 'Manual verification required',
      explanation: `Total sugar ${basisLabel} could not be confirmed from the nutrition label to check the 0.5 g limit.`,
      fssaiRule,
    };
  }

  if (claim.id === 'no_added_sugar') {
    const fssaiRule = 'FSS (Advertising and Claims) Reg., 2018 — Reg. 6: No sugars or sweetening ingredients (including honey, jaggery, syrups, or fruit concentrates used to sweeten) may be added. If natural sugars exist, the pack must state "CONTAINS NATURALLY OCCURRING SUGARS".';

    if (allAddedSugars.length > 0) {
      return {
        ...claim,
        backEvidence: `${joinNames(allAddedSugars)} detected`,
        status: 'red',
        resultLabel: 'Added sugar detected',
        explanation: `${joinNames(allAddedSugars)} appears in the ingredient list, contradicting "No Added Sugar".`,
        fssaiRule,
      };
    }
    if (addedSugar.present && addedSugar.normalizedG !== null && !addedSugar.uncertain && addedSugar.normalizedG > 0) {
      return {
        ...claim,
        backEvidence: `Added Sugars: ${formatG(addedSugar.normalizedG)} ${addedSugar.basis}`,
        status: 'red',
        resultLabel: 'Contradicted',
        explanation: `The nutrition label declares ${formatG(addedSugar.normalizedG)} added sugar, contradicting "No Added Sugar".`,
        fssaiRule,
      };
    }
    if (hasIngredientsData) {
      const zeroAddedDeclared = addedSugar.present && addedSugar.normalizedG === 0 && !addedSugar.uncertain;
      const naturalSugarPresent = totalSugar.present && totalSugar.normalizedG !== null && totalSugar.normalizedG > 0;
      const altNote = allAltSweeteners.length > 0 ? ` Note: ${joinNames(allAltSweeteners)} detected.` : '';

      if (zeroAddedDeclared && (!naturalSugarPresent || hasNaturalSugarStatement)) {
        return {
          ...claim,
          backEvidence: allAltSweeteners.length > 0 ? `No sugar added; ${joinNames(allAltSweeteners)} detected` : 'No added sugar ingredient detected',
          status: 'green',
          resultLabel: 'Supported',
          explanation: `No added sugar ingredients found and added sugars are declared as 0 g.${naturalSugarPresent ? ' Natural sugars notice detected.' : ''}${altNote}`,
          fssaiRule,
        };
      }
      return {
        ...claim,
        backEvidence: allAltSweeteners.length > 0 ? `No sugar added; ${joinNames(allAltSweeteners)} detected` : 'No added sugar ingredient detected',
        status: 'orange',
        resultLabel: 'Needs nutrition/rule verification',
        explanation: `No added sugar ingredient was found. Check the pack for "Added Sugars: 0 g"${naturalSugarPresent && !hasNaturalSugarStatement ? ' and the "Contains naturally occurring sugars" notice' : ''}.${altNote}`,
        fssaiRule,
      };
    }
    return {
      ...claim,
      backEvidence: backNoneText,
      status: 'orange',
      resultLabel: 'Insufficient evidence',
      explanation: 'Upload or verify a clear photo of the ingredients panel to confirm no sugars were added.',
      fssaiRule,
    };
  }

  if (claim.id === 'no_refined_sugar') {
    const fssaiRule = 'Unstandardized claim (no fixed FSSAI numeric limit). Must mean refined sugars were not added and must not hide total or added sugar from unrefined sweeteners like honey, jaggery, or date syrup.';

    if (refinedSugars.length > 0) {
      return {
        ...claim,
        backEvidence: `${joinNames(refinedSugars)} detected`,
        status: 'red',
        resultLabel: 'Refined sugar detected',
        explanation: `${joinNames(refinedSugars)} was found in the ingredient list, contradicting "No Refined Sugar".`,
        fssaiRule,
      };
    }
    if (naturalSugars.length > 0) {
      return {
        ...claim,
        backEvidence: `${joinNames(naturalSugars)} detected`,
        status: 'orange',
        resultLabel: 'Alternative sweetener detected',
        explanation: `No refined white sugar found, but ${joinNames(naturalSugars)} is present and still contributes sugar and calories.`,
        fssaiRule,
      };
    }
    if (hasIngredientsData) {
      return {
        ...claim,
        backEvidence: allAltSweeteners.length > 0 ? `${joinNames(allAltSweeteners)} detected` : 'No refined sugar detected',
        status: 'green',
        resultLabel: 'Supported by ingredients',
        explanation: `No refined sugar ingredient was found.${allAltSweeteners.length > 0 ? ` Contains ${joinNames(allAltSweeteners)}.` : ''}`,
        fssaiRule,
      };
    }
    return {
      ...claim,
      backEvidence: backNoneText,
      status: 'orange',
      resultLabel: 'Insufficient evidence',
      explanation: 'Could not read the ingredients list clearly to check for refined sugars.',
      fssaiRule,
    };
  }

  if (claim.id === 'naturally_sweetened') {
    const fssaiRule = 'Unstandardized marketing claim. Under general FSSAI Advertising and Claims rules (Reg. 9 / Schedule V for "natural" wording), the claim must not mislead consumers or hide artificial sweeteners.';

    if (artificialSweeteners.length > 0) {
      return {
        ...claim,
        backEvidence: `${joinNames(artificialSweeteners)} detected`,
        status: 'red',
        resultLabel: 'Artificial sweetener detected',
        explanation: `${joinNames(artificialSweeteners)} is an artificial/non-nutritive sweetener, contradicting "Naturally Sweetened".`,
        fssaiRule,
      };
    }
    if (naturalAltSweeteners.length > 0 || naturalSugars.length > 0 || polyols.length > 0) {
      const matched = [...naturalAltSweeteners, ...naturalSugars, ...polyols];
      return {
        ...claim,
        backEvidence: `${joinNames(matched)} detected`,
        status: 'orange',
        resultLabel: 'Check claim conditions',
        explanation: `Contains ${joinNames(matched)}. "Naturally sweetened" is not a standardized FSSAI term — check total sugar and sweetener disclosures on the pack.`,
        fssaiRule,
      };
    }
    return {
      ...claim,
      backEvidence: backNoneText,
      status: 'orange',
      resultLabel: 'Manual verification required',
      explanation: 'Could not verify which sweetening ingredients are used from the extracted text.',
      fssaiRule,
    };
  }

  if (claim.id === 'no_artificial_sweeteners') {
    const fssaiRule = 'Evaluated against declared ingredients and FSS (Labelling and Display) Reg., 2020 artificial sweetener rules (e.g., INS 950, 951, 952, 954, 955, 961, 969).';

    if (artificialSweeteners.length > 0) {
      return {
        ...claim,
        backEvidence: `${joinNames(artificialSweeteners)} detected`,
        status: 'red',
        resultLabel: 'Artificial sweetener detected',
        explanation: `${joinNames(artificialSweeteners)} appears on the back label, contradicting "No Artificial Sweeteners".`,
        fssaiRule,
      };
    }
    if (hasIngredientsData) {
      const nonArt = [...naturalAltSweeteners, ...polyols];
      return {
        ...claim,
        backEvidence: nonArt.length > 0 ? `Only ${joinNames(nonArt)} detected` : 'No artificial sweeteners detected',
        status: 'green',
        resultLabel: 'Supported',
        explanation: nonArt.length > 0
          ? `No listed artificial sweeteners found. Contains ${joinNames(nonArt)} (plant-derived or polyol).`
          : 'No artificial sweeteners (sucralose, aspartame, saccharin, acesulfame-K) were found.',
        fssaiRule,
      };
    }
    return {
      ...claim,
      backEvidence: backNoneText,
      status: 'orange',
      resultLabel: 'Insufficient evidence',
      explanation: 'Ingredient list could not be read clearly to rule out artificial sweeteners.',
      fssaiRule,
    };
  }

  // unsweetened
  const fssaiRule = 'Evaluated from the ingredient list: "Unsweetened" implies neither nutritive sugars nor alternative sweeteners have been added during processing.';
  const anySweetener = [...allAddedSugars, ...allAltSweeteners];
  if (anySweetener.length > 0) {
    return {
      ...claim,
      backEvidence: `${joinNames(anySweetener)} detected`,
      status: 'red',
      resultLabel: 'Sweetener detected',
      explanation: `${joinNames(anySweetener)} was found on the back label, contradicting "Unsweetened".`,
      fssaiRule,
    };
  }
  if (addedSugar.present && addedSugar.normalizedG !== null && !addedSugar.uncertain && addedSugar.normalizedG > 0) {
    return {
      ...claim,
      backEvidence: `Added Sugars: ${formatG(addedSugar.normalizedG)} ${addedSugar.basis}`,
      status: 'red',
      resultLabel: 'Contradicted',
      explanation: `Nutrition label declares ${formatG(addedSugar.normalizedG)} added sugar.`,
      fssaiRule,
    };
  }
  if (hasIngredientsData) {
    return {
      ...claim,
      backEvidence: 'No sugar or sweetener detected',
      status: 'green',
      resultLabel: 'Supported by ingredients',
      explanation: 'No added sugars or sweeteners were detected in the ingredient list (natural intrinsic sugars may still occur).',
      fssaiRule,
    };
  }
  return {
    ...claim,
    backEvidence: backNoneText,
    status: 'orange',
    resultLabel: 'Insufficient evidence',
    explanation: 'Verify the full ingredient list on the package to confirm no sweeteners were added.',
    fssaiRule,
  };
}

/**
 * Main entrypoint — analyzes an existing LabelLens audit object without extra uploads.
 */
export function verifySugarAndSweetenerClaims(auditData = {}, netQuantity = '') {
  const rawOcr = String(auditData?.raw_ocr_text || '');
  const panels = splitOcrPanels(rawOcr, auditData?.ocr_metadata);
  const sugarNutrition = extractSugarNutrition(auditData, netQuantity);
  const frontClaims = detectFrontClaims(auditData, panels);
  const sweetenerScan = detectBackSweeteners(auditData);

  const comparisons = frontClaims.map((c) => verifyClaim(c, sweetenerScan, sugarNutrition, rawOcr));

  const summary = {
    totalClaims: comparisons.length,
    supported: comparisons.filter((c) => c.status === 'green').length,
    review: comparisons.filter((c) => c.status === 'orange').length,
    contradicted: comparisons.filter((c) => c.status === 'red').length,
  };

  // FSSAI mandatory box notices worth reminding consumers about when specific sweeteners are present
  const sweetenerNotices = [];
  if (sweetenerScan.artificialSweeteners.some((a) => a.id === 'aspartame')) {
    sweetenerNotices.push('Aspartame detected: FSSAI requires the label box warning "NOT RECOMMENDED FOR PHENYLKETONURICS" and applicable advisory text.');
  }
  if (sweetenerScan.artificialSweeteners.length > 0) {
    sweetenerNotices.push('Artificial/non-nutritive sweetener detected: FSSAI requires naming the sweetener inside a rectangular declaration box on the label.');
  }
  if (sweetenerScan.polyols.length > 0) {
    sweetenerNotices.push('Polyol (sugar alcohol) detected: If present at 10% or more, FSSAI requires the warning "Polyols may have laxative effect".');
  }

  return {
    panels,
    sugarNutrition,
    sweetenerScan,
    comparisons,
    summary,
    sweetenerNotices,
  };
}
