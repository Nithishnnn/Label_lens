import React, { useMemo, useState, useEffect } from 'react';
import { HeartPulse, ShieldAlert, ExternalLink, Info, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { isMeaningfulValue } from '../lib/nutritionValidator';

const CACHE_KEY = 'labellens_med_img_cache_v1';
const BASE_URL = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

// Reject Google Images thumbnail proxies or invalid empty schemes
function isValidImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/encrypted-tbn\d*\.gstatic\.com|images\.google\.|google\.[a-z.]+\/imgres/i.test(trimmed)) {
    return false;
  }
  return trimmed.startsWith('/') || trimmed.startsWith('https://') || trimmed.startsWith('http://');
}

function readCachedUrl(conditionId) {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    const val = map?.[conditionId];
    return isValidImageUrl(val) ? val : null;
  } catch {
    return null;
  }
}

function writeCachedUrl(conditionId, url) {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[conditionId] = url;
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

// Verified medical condition library.
// Primary: locally bundled clinical textbook illustrations in /public/medical/
//          (guaranteed HTTP 200, zero CORS/hotlink blocks, matches white/navy UI).
// Fallback: verified HTTP-200 Wikimedia Commons URLs where clean diagrams exist.
const MEDICAL_LIBRARY = {
  diabetes_obesity: {
    id: 'diabetes_obesity',
    sources: [
      `${BASE_URL}medical/diabetes_obesity.jpg`,
    ],
    alt: 'Medical illustration of obesity and type 2 diabetes metabolic risk',
    condition: 'Obesity & Type 2 Diabetes',
    sourceLabel: 'WHO • CDC • NHS',
    sourceUrl: 'https://www.who.int/news-room/fact-sheets/detail/healthy-diet',
  },
  obesity: {
    id: 'obesity',
    sources: [
      `${BASE_URL}medical/obesity.jpg`,
      `${BASE_URL}medical/diabetes_obesity.jpg`,
    ],
    alt: 'Medical illustration of obesity and energy imbalance',
    condition: 'Obesity',
    sourceLabel: 'WHO • NHS • CDC',
    sourceUrl: 'https://www.who.int/news-room/fact-sheets/detail/obesity-and-overweight',
  },
  tooth_decay: {
    id: 'tooth_decay',
    sources: [
      `${BASE_URL}medical/tooth_decay.jpg`,
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1b/Five_depths_of_tooth_decay_and_their_treatment_-_mandibular_first_molar_section.svg/500px-Five_depths_of_tooth_decay_and_their_treatment_-_mandibular_first_molar_section.svg.png',
    ],
    alt: 'Medical illustration of dental cavities and tooth enamel decay',
    condition: 'Dental Cavities',
    sourceLabel: 'WHO • CDC • Wikimedia',
    sourceUrl: 'https://www.cdc.gov/nutrition/php/data-research/added-sugars.html',
  },
  hypertension: {
    id: 'hypertension',
    sources: [
      `${BASE_URL}medical/hypertension.jpg`,
    ],
    alt: 'Medical illustration of hypertension and high blood pressure',
    condition: 'Hypertension (High Blood Pressure)',
    sourceLabel: 'WHO • CDC • NHS',
    sourceUrl: 'https://www.who.int/news-room/fact-sheets/detail/sodium-reduction',
  },
  cholesterol_artery: {
    id: 'cholesterol_artery',
    sources: [
      `${BASE_URL}medical/cholesterol_artery.jpg`,
    ],
    alt: 'Medical illustration of LDL cholesterol plaque buildup in arteries',
    condition: 'LDL Cholesterol & Artery Plaque',
    sourceLabel: 'CDC • NHS',
    sourceUrl: 'https://www.cdc.gov/cholesterol/about/ldl-and-hdl-cholesterol-and-triglycerides.html',
  },
  allergic_reaction: {
    id: 'allergic_reaction',
    sources: [
      `${BASE_URL}medical/allergic_reaction.jpg`,
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/cb/Hives_Urticaria.jpg/500px-Hives_Urticaria.jpg',
    ],
    alt: 'Medical illustration of an allergic skin reaction',
    condition: 'Allergic Skin Reaction',
    sourceLabel: 'NHS • CDC • Wikimedia',
    sourceUrl: 'https://www.nhs.uk/conditions/food-allergy/',
  },
  digestive_sensitivity: {
    id: 'digestive_sensitivity',
    sources: [
      `${BASE_URL}medical/digestive_inflammation.jpg`,
    ],
    alt: 'Medical illustration of digestive tract sensitivity',
    condition: 'Digestive Sensitivity',
    sourceLabel: 'NHS • CDC',
    sourceUrl: 'https://www.nhs.uk/live-well/eat-well/how-to-eat-a-balanced-diet/',
  },
};

/**
 * Resilient medical image loader with:
 * - URL validation (rejects Google Images thumbnails & invalid schemes)
 * - sessionStorage caching of verified working URLs
 * - Automatic ordered fallback across verified sources on error
 * - Smooth loading indicator & zero broken-image icons
 */
function MedicalIllustration({ cond }) {
  const validSources = useMemo(() => {
    const cached = readCachedUrl(cond.id);
    const list = (cond.sources || []).filter(isValidImageUrl);
    if (cached && list.includes(cached)) {
      return [cached, ...list.filter((u) => u !== cached)];
    }
    return list;
  }, [cond.id, cond.sources]);

  const [sourceIndex, setSourceIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [exhausted, setExhausted] = useState(false);

  const activeUrl = validSources[sourceIndex] || null;

  useEffect(() => {
    setSourceIndex(0);
    setLoaded(false);
    setExhausted(false);
  }, [cond.id]);

  const handleLoad = (e) => {
    if (e.currentTarget.naturalWidth > 0 && activeUrl) {
      writeCachedUrl(cond.id, activeUrl);
      setLoaded(true);
    } else {
      handleError();
    }
  };

  const handleError = () => {
    setLoaded(false);
    if (sourceIndex + 1 < validSources.length) {
      setSourceIndex((idx) => idx + 1);
    } else {
      setExhausted(true);
    }
  };

  return (
    <figure className="rounded-xl overflow-hidden border border-slate-200 dark:border-white/[0.12] bg-white p-2 flex flex-col items-center text-center shadow-2xs w-36 sm:w-full shrink-0">
      <div className="relative w-28 h-28 flex items-center justify-center bg-white rounded-lg overflow-hidden">
        {!loaded && !exhausted && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-50">
            <Loader2 className="w-5 h-5 text-blue-600 animate-spin" aria-label="Loading illustration" />
          </div>
        )}
        {activeUrl && !exhausted ? (
          <img
            key={activeUrl}
            src={activeUrl}
            alt={cond.alt}
            onLoad={handleLoad}
            onError={handleError}
            className={`w-full h-full object-contain transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          />
        ) : (
          <a
            href={cond.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[10px] font-semibold text-blue-700 hover:underline p-2 leading-tight"
          >
            View medical reference
          </a>
        )}
      </div>
      <figcaption className="text-[10.5px] font-bold text-[#0C2340] leading-tight px-1 pt-1.5">
        {cond.condition}
      </figcaption>
    </figure>
  );
}

function classifyIngredientForHealth(rawName, metaPurpose = '', insCode = null) {
  const lower = String(rawName || '').toLowerCase();

  // Allergens (milk, wheat, peanut, soy, nuts, egg, fish, etc.)
  if (/(milk|dairy|butter\s*milk|whey|casein|lactose|cream\b|cheese|ghee|skimmed\s*milk)/i.test(lower)) {
    const isAlsoSatFat = /(butter|ghee|cream)/i.test(lower);
    return {
      category: 'Allergen',
      tone: 'red',
      purpose: metaPurpose || 'Provides flavour, protein, or creamy texture.',
      riskText: isAlsoSatFat
        ? 'May trigger allergic skin or immune reactions in milk-sensitive individuals. Frequent excess intake of dairy fats may also raise LDL cholesterol.'
        : 'May trigger allergic reactions (hives, rash, or swelling) in people with milk allergy.',
      conditions: isAlsoSatFat
        ? [MEDICAL_LIBRARY.allergic_reaction, MEDICAL_LIBRARY.cholesterol_artery]
        : [MEDICAL_LIBRARY.allergic_reaction],
    };
  }

  if (/(peanut|groundnut|almond|cashew|walnut|pistachio|hazelnut|tree\s*nut|sesame|egg|soy\b|soya|fish|shrimp|prawn|crustacean|shellfish|mustard|sulphit|sulfit)/i.test(lower)) {
    return {
      category: 'Allergen',
      tone: 'red',
      purpose: metaPurpose || 'Common food ingredient for flavour, protein, or binding.',
      riskText: 'May trigger mild to severe allergic skin or immune reactions in sensitive individuals.',
      conditions: [MEDICAL_LIBRARY.allergic_reaction],
    };
  }

  if (/(wheat|gluten|maida|refined\s*wheat|barley|rye|semolina|suji)/i.test(lower)) {
    const isRefined = /(maida|refined\s*wheat)/i.test(lower);
    return {
      category: isRefined ? 'Allergen & Refined Carb' : 'Allergen',
      tone: 'amber',
      purpose: metaPurpose || 'Forms the main structure and dough texture of the food.',
      riskText: isRefined
        ? 'Contains gluten, which may trigger allergic reactions or sensitivity. High intake of refined flour may also contribute to blood sugar spikes and weight gain.'
        : 'Contains gluten, which may trigger allergic reactions or sensitivity in wheat-allergic or celiac individuals.',
      conditions: isRefined
        ? [MEDICAL_LIBRARY.allergic_reaction, MEDICAL_LIBRARY.diabetes_obesity]
        : [MEDICAL_LIBRARY.allergic_reaction],
    };
  }

  // Sugars
  if (/(sugar|sucrose|glucose|fructose|dextrose|maltose|invert\s*syrup|corn\s*syrup|honey|jaggery|maltodextrin|liquid\s*glucose)/i.test(lower)) {
    return {
      category: 'Sugar / Sweetener',
      tone: 'amber',
      purpose: metaPurpose || 'Adds sweetness, flavour, browning, and shelf stability.',
      riskText: 'Excessive consumption over time may increase the risk of obesity, type 2 diabetes, and dental cavities.',
      conditions: [MEDICAL_LIBRARY.diabetes_obesity, MEDICAL_LIBRARY.tooth_decay],
    };
  }

  // Sodium / Salt
  if (/(iodised\s*salt|iodized\s*salt|\bsalt\b|sodium|msg|monosodium|brine)/i.test(lower)) {
    return {
      category: 'Sodium / Salt',
      tone: 'amber',
      purpose: metaPurpose || 'Enhances taste and helps preserve packaged foods.',
      riskText: 'Excessive sodium intake may increase blood pressure (hypertension) and strain the heart.',
      conditions: [MEDICAL_LIBRARY.hypertension],
    };
  }

  // Saturated / Trans Fats
  if (/(palm\s*oil|palmolein|saturated\s*fat|trans\s*fat|hydrogenated|vanaspati|margarine|coconut\s*oil|cocoa\s*butter|lard|tallow|shortening)/i.test(lower)) {
    return {
      category: 'Fat / Oil',
      tone: 'amber',
      purpose: metaPurpose || 'Improves crispness, richness, and shelf life.',
      riskText: 'Excessive consumption can raise LDL cholesterol and contribute to plaque buildup in arteries.',
      conditions: [MEDICAL_LIBRARY.cholesterol_artery],
    };
  }

  // Excessive calories / energy
  if (/(excessive\s*calories|energy|calories)/i.test(lower)) {
    return {
      category: 'Energy / Calories',
      tone: 'amber',
      purpose: metaPurpose || 'Measures total energy provided by the food per serving or 100 g.',
      riskText: 'Frequent excessive calorie intake beyond daily energy needs may lead to weight gain and obesity.',
      conditions: [MEDICAL_LIBRARY.obesity],
    };
  }

  // General edible oils
  if (/(vegetable\s*oil|edible\s*oil|sunflower\s*oil|soybean\s*oil|canola\s*oil|rice\s*bran\s*oil|\boil\b)/i.test(lower)) {
    return {
      category: 'Fat / Oil',
      tone: 'blue',
      purpose: metaPurpose || 'Used for cooking, texture, and flavour retention.',
      riskText: 'High fat intake adds extra calories and, when rich in saturated fat, may raise LDL cholesterol.',
      conditions: [MEDICAL_LIBRARY.cholesterol_artery],
    };
  }

  // Food Additives / INS codes
  if (insCode || /(emulsifier|stabilizer|stabiliser|preservative|colour|color|sweetener|acidity\s*regulator|raising\s*agent|flavour|flavor|thickener|antioxidant|lecithin|bicarbonate)/i.test(`${lower} ${metaPurpose}`)) {
    return {
      category: insCode ? `Additive (${insCode})` : 'Food Additive',
      tone: 'blue',
      purpose: metaPurpose || 'Helps maintain texture, rising, colour, or freshness.',
      riskText: 'Permitted additives are regulated, though excessive intake may cause digestive sensitivity in some people.',
      conditions: [MEDICAL_LIBRARY.digestive_sensitivity],
    };
  }

  return {
    category: 'Ingredient',
    tone: 'green',
    purpose: metaPurpose || 'Contributes natural flavour, aroma, nutrition, or bulk.',
    riskText: 'No specific excessive-intake disease link is flagged for this ingredient alone.',
    conditions: [],
  };
}

const BADGE_STYLE = {
  red: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  amber: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  blue: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
};

export default function HealthInsightsPanel({
  ingredientRows = [],
  nutritionValidation,
  healthObs,
}) {
  const insightCards = useMemo(() => {
    const cards = [];
    const seen = new Set();

    const map = nutritionValidation?.parsedMap || {};
    const sugarVal = map.total_sugar?.present ? map.total_sugar.extractedValue : (map.added_sugar?.present ? map.added_sugar.extractedValue : null);
    const sodiumVal = map.sodium?.present ? map.sodium.extractedValue : null;
    const satFatVal = map.saturated_fat?.present ? map.saturated_fat.extractedValue : null;
    const energyRow = map.energy;
    const energyVal = energyRow?.present ? energyRow.extractedValue : null;
    const energyNum = energyRow?.present && typeof energyRow.numericValue === 'number' ? energyRow.numericValue : null;

    let coveredSugar = false;
    let coveredSodium = false;
    let coveredSatFat = false;

    ingredientRows.forEach((row, idx) => {
      const name = String(row?.name || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);

      const info = classifyIngredientForHealth(name, row?.purpose !== 'Primary Food Ingredient' ? row?.purpose : '', row?.insCode);
      let declaredAmount = null;
      if (info.category === 'Sugar / Sweetener' && sugarVal) {
        declaredAmount = sugarVal;
        coveredSugar = true;
      } else if (info.category === 'Sodium / Salt' && sodiumVal) {
        declaredAmount = sodiumVal;
        coveredSodium = true;
      } else if (/saturated/i.test(name) && satFatVal) {
        declaredAmount = satFatVal;
        coveredSatFat = true;
      }

      cards.push({
        id: `ing_${idx}_${key.slice(0, 16)}`,
        name,
        insCode: row?.insCode || null,
        declaredAmount,
        ...info,
      });
    });

    if (!coveredSugar && sugarVal) {
      cards.unshift({
        id: 'nutr_sugar',
        name: 'Sugar (from Nutrition Table)',
        declaredAmount: sugarVal,
        ...classifyIngredientForHealth('sugar'),
      });
    }
    if (!coveredSodium && sodiumVal) {
      cards.unshift({
        id: 'nutr_sodium',
        name: 'Sodium (from Nutrition Table)',
        declaredAmount: sodiumVal,
        ...classifyIngredientForHealth('sodium'),
      });
    }
    if (!coveredSatFat && satFatVal) {
      cards.unshift({
        id: 'nutr_satfat',
        name: 'Saturated Fat (from Nutrition Table)',
        declaredAmount: satFatVal,
        ...classifyIngredientForHealth('saturated fat'),
      });
    }
    // Excessive calories -> Obesity illustration (only when calories are declared and energy-dense)
    if (energyVal && energyNum !== null && energyNum >= 250 && energyRow?.status !== 'red') {
      cards.unshift({
        id: 'nutr_calories',
        name: 'Excessive Calories / Energy',
        declaredAmount: energyVal,
        ...classifyIngredientForHealth('excessive calories'),
      });
    }

    const weight = { red: 0, amber: 1, blue: 2, green: 3 };
    return cards.sort((a, b) => (weight[a.tone] ?? 9) - (weight[b.tone] ?? 9));
  }, [ingredientRows, nutritionValidation]);

  return (
    <div className="space-y-4 w-full min-w-0">
      <div className="app-card p-5 bg-white dark:bg-[#0C2340] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
              <HeartPulse className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#0C2340] dark:text-white">
                Health Insights & Associated Conditions
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-300">
                Verified medical illustrations matched to ingredients detected in this product.
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30">
            {insightCards.length} item{insightCards.length === 1 ? '' : 's'} reviewed
          </span>
        </div>

        <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <span>
            <strong>Educational guidance only:</strong> These are <strong>possible health associations or risks from frequent excessive consumption</strong> — not guaranteed outcomes from eating one product. This tool does not diagnose users and is separate from FSSAI legal rules.
          </span>
        </div>
      </div>

      {insightCards.length > 0 ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {insightCards.map((item) => (
            <article
              key={item.id}
              className="app-card p-4 sm:p-5 bg-white dark:bg-[#0C2340] flex flex-col sm:flex-row gap-4 justify-between items-stretch hover:border-blue-300 dark:hover:border-blue-500/40 transition-colors"
            >
              <div className="flex-1 min-w-0 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold text-[#0C2340] dark:text-white break-words">
                    {item.name}
                  </h3>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${BADGE_STYLE[item.tone]}`}>
                    {item.tone === 'red' && <ShieldAlert className="w-3 h-3 shrink-0" />}
                    {item.tone === 'amber' && <AlertTriangle className="w-3 h-3 shrink-0" />}
                    {item.tone === 'green' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                    <span>{item.category}</span>
                  </span>
                  {item.declaredAmount && (
                    <span className="px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold bg-slate-100 dark:bg-white/[0.08] text-[#0C2340] dark:text-slate-200">
                      {item.declaredAmount}
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <strong className="text-[#0C2340] dark:text-white">Purpose:</strong> {item.purpose}
                </p>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] space-y-1">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                    Possible Health Consideration
                  </span>
                  <p className="text-xs text-[#0C2340] dark:text-slate-100 leading-relaxed">
                    {item.riskText}
                  </p>
                </div>

                {item.conditions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {item.conditions.map((cond) => (
                      <a
                        key={cond.id}
                        href={cond.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:underline"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span>{cond.condition} ({cond.sourceLabel})</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {item.conditions.length > 0 && (
                <div className="shrink-0 flex flex-wrap sm:flex-col gap-2.5 justify-start sm:w-36">
                  {item.conditions.map((cond) => (
                    <MedicalIllustration key={cond.id} cond={cond} />
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <div className="app-card p-10 text-center text-xs text-slate-500 space-y-1.5">
          <HeartPulse className="w-6 h-6 mx-auto text-slate-300" />
          <p className="font-semibold text-[#0C2340] dark:text-white">No Ingredients or Nutrients Available</p>
          <p>Scan a clear photo of the ingredients list or nutrition table to see associated health insights.</p>
        </div>
      )}

      {(healthObs?.aiExplanation || healthObs?.demographicAlerts?.length > 0) && (
        <div className="app-card p-4 bg-white dark:bg-[#0C2340] space-y-2 text-xs">
          <h3 className="font-bold text-[#0C2340] dark:text-white">Additional Label Notes (Informational)</h3>
          {healthObs.aiExplanation && <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{healthObs.aiExplanation}</p>}
          {healthObs.demographicAlerts.map((a, idx) => (
            <p key={idx} className="text-amber-800 dark:text-amber-300">
              <strong>{a.group}:</strong> {a.reason || a.advice || a.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
