export type Constraints = {
  maxTotal?: number;
  maxEtaMinutes?: number;
  allergens: string[];
  diet?: 'veg' | 'jain';
  restaurantName?: string;
  maxSpice?: number;
};

const knownAllergens: Record<string, string> = {
  peanut: 'peanut', peanuts: 'peanut', groundnut: 'peanut', groundnuts: 'peanut',
  moongphali: 'peanut', mungfali: 'peanut', moongfali: 'peanut', nuts: 'nuts', nut: 'nuts',
  dairy: 'dairy', milk: 'dairy', lactose: 'dairy', paneer: 'dairy', doodh: 'dairy', malai: 'dairy', ghee: 'dairy',
  egg: 'egg', eggs: 'egg', anda: 'egg', ande: 'egg',
  gluten: 'gluten', wheat: 'gluten', gehu: 'gluten', maida: 'gluten', atta: 'gluten',
  soy: 'soy', soya: 'soy', soybean: 'soy',
  shellfish: 'shellfish', prawns: 'shellfish', prawn: 'shellfish', jhinga: 'shellfish', shrimp: 'shellfish', crab: 'shellfish',
  almonds: 'tree_nut', almond: 'tree_nut', badam: 'tree_nut',
  cashew: 'tree_nut', cashews: 'tree_nut', kaju: 'tree_nut',
  walnuts: 'tree_nut', walnut: 'tree_nut',
  sesame: 'sesame', fish: 'fish'
};

export function isAffirmative(message: string) {
  return /^(yes|y|confirm|place it|go ahead|haan|haan ji|kar do|order kar do|theek hai|bhej do|chalo kar do)[.!\s]*$/i.test(message.trim());
}

export function mergeConstraints(previous: Constraints, message: string): Constraints {
  const text = message.toLowerCase();
  const money = text.match(/(?:under|below|at most|maximum|max|less than|within)\s*(?:₹|rs\.?\s*|inr\s*)?(\d{1,7})(?:\s*(?:rupees|rs|₹))?(?!\s*(?:min(?:ute)?s?))\b|(?:₹|rs\.?\s*|inr\s*)(\d{1,7})/i);
  const time = text.match(/(?:within|under|in|at most|maximum|max)\s*(\d{1,3})\s*(?:minutes?|mins?)\b/i);
  const maxTotal = money ? Number(money[1] ?? money[2]) : undefined;
  const maxEtaMinutes = time ? Number(time[1]) : undefined;
  const venue = text.match(/\bfrom\s+([\p{L}\d][\p{L}\d '&-]{1,79})(?=[,.?!]|$)/u)?.[1]?.trim();
  const restaurantName = venue && !/^(?:any|the same|another|here|there|my cart|the cart|your cart|this cart|the menu)\b/.test(venue)
    ? venue.replace(/\s+(?:instead|please|and (?:show|preview|add|order)|for (?:me|two|one))\b.*$/, '').trim() : previous.restaurantName;
  const exclusions = new Set(previous.allergens);
  const diet = /\bjain\b/i.test(text) ? 'jain' :
    /\b(?:vegetarian|veg)\b/i.test(text) && !/\bnon[- ]?veg/i.test(text) ? 'veg' : undefined;
  const phrases = text.match(/(?:no|avoid|without|allergic to|allergy to|free of)\s+[a-z ,_-]+/g) ?? [];
  for (const phrase of phrases) {
    const words = phrase.replace(/^(?:no|avoid|without|allergic to|allergy to|free of)\s+/, '').split(/[^a-z_]+/).filter(Boolean);
    if (words.length && !words.some(word => knownAllergens[word])) exclusions.add(words[0]);
    for (const word of words) {
      if (knownAllergens[word]) exclusions.add(knownAllergens[word]);
    }
  }
  return {
    maxTotal: maxTotal === undefined ? previous.maxTotal : Math.min(previous.maxTotal ?? Infinity, maxTotal),
    maxEtaMinutes: maxEtaMinutes === undefined ? previous.maxEtaMinutes : Math.min(previous.maxEtaMinutes ?? Infinity, maxEtaMinutes),
    allergens: [...exclusions],
    ...(restaurantName ? { restaurantName } : {}),
    ...(previous.maxSpice !== undefined ? { maxSpice: previous.maxSpice } : {}),
    ...(previous.diet === 'jain' || diet === 'jain' ? { diet: 'jain' as const } :
      previous.diet || diet ? { diet: 'veg' as const } : {})
  };
}
