export type Constraints = {
  maxTotal?: number;
  maxEtaMinutes?: number;
  allergens: string[];
  diet?: 'veg' | 'jain';
  restaurantName?: string;
  maxSpice?: number;
  namedDish?: string;
  namedQuantity?: number;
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
  // Recognize a single explicitly numbered dish. Generic requests and multi-item
  // phrases remain available to the agent for clarification.
  const numbered = text.match(/\b(?:order|get me)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+([\p{L}][\p{L} -]{2,65}?)(?=\s+(?:for|from|under|below|within|please|without|with)\b|[,.!?]|$)/u);
  const phrase = numbered?.[2]?.trim();
  const named = phrase && !/\b(?:and|or|something|anything|dish|dishes|meal|meals|food|items?|vegetarian|veg|jain|spicy|light|mild)\b/.test(phrase)
    ? phrase.replace(/s$/, '') : undefined;
  const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const quantity = numbered ? numbers[numbered[1]] ?? Number(numbered[1]) : undefined;
  const forTwo = text.match(/^(?:order |get me )?([a-z]+ [a-z]+) for (?:two|2)[.! ]*$/)?.[1];
  const pair = forTwo && !/\b(?:order|get|please|table|food|dinner|breakfast|lunch|meals?|something|anything|dishes|spicy|light|veg|vegetarian|jain)\b/.test(forTwo) ? forTwo : undefined;
  const clearNamed = /\b(?:swap|replace|remove|something else|different dish|order something|order anything)\b/.test(text);
  const namedDish = named ?? pair ?? (clearNamed ? undefined : previous.namedDish);
  const editQuantity = text.match(/\b(?:make it|make them|quantity(?: to| of)?|change (?:it|them) to)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/)?.[1];
  const namedQuantity = named ? quantity : pair ? 2 : clearNamed ? undefined : previous.namedDish && editQuantity
    ? numbers[editQuantity] ?? Number(editQuantity) : previous.namedQuantity;
  const exclusions = new Set(previous.allergens);
  const diet = /\bjain\b/i.test(text) ? 'jain' :
    /\b(?:vegetarian|veg)\b/i.test(text) && !/\bnon[- ]?veg/i.test(text) ? 'veg' : undefined;
  for (const match of text.matchAll(/\b([a-z]+)[ -]free\b/g)) {
    if (knownAllergens[match[1]]) exclusions.add(knownAllergens[match[1]]);
  }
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
    ...(namedDish ? { namedDish, namedQuantity } : {}),
    ...(previous.maxSpice !== undefined ? { maxSpice: previous.maxSpice } : {}),
    ...(previous.diet === 'jain' || diet === 'jain' ? { diet: 'jain' as const } :
      previous.diet || diet ? { diet: 'veg' as const } : {})
  };
}
