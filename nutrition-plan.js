/**
 * nutrition-plan.js
 * Daily nutrition advice + meal suggestions for endurance training.
 *
 * Dietary constraints: No red meat, no pork. Chicken and fish fine.
 * Goals: Support marathon + ultra marathon training with periodised nutrition.
 */

'use strict';

const { getTrainingPlan } = require('./training-plan');

// ─── Weekly Overrides ──────────────────────────────────────────────────────────────
// Keyed by ISO week start date (Monday, YYYY-MM-DD).
// Overrides the default MEAL_PLANS for that specific week.
// Remove or comment out once the week has passed.

const WEEKLY_OVERRIDES = {
  '2026-06-08': { days: [
    // Monday — Yoga (8–9am) + Home gym + Easy run
    {
      breakfast:   'Overnight oats with banana, almond butter, and a drizzle of honey',
      lunch:       'Chicken and quinoa bowl with roasted peppers, cucumber, and tahini dressing',
      dinner:      '🍳 Shakshuka with Feta + chickpeas — cook 2 portions (leftover = Tuesday lunch)',
      snacks:      ['Greek yoghurt with blueberries', 'Handful of mixed nuts', 'Banana'],
      preWorkout:  'Banana + coffee before run',
      postWorkout: 'Greek yoghurt + granola or protein shake',
    },
    // Tuesday — Home gym
    {
      breakfast:   'Scrambled eggs on sourdough with avocado and cherry tomatoes',
      lunch:       '🍳 Shakshuka with Feta (leftover from Monday)',
      dinner:      '🍋 Ceviche — white fish cured in lime with red onion, chilli, coriander. Serve with plantain chips + sweet potato — cook 2 portions',
      snacks:      ['Apple + almond butter', 'Boiled egg', 'Medjool dates (3–4)'],
      preWorkout:  'Oat bar or banana 45 min before gym',
      postWorkout: 'Protein shake or Greek yoghurt + granola',
    },
    // Wednesday — Home gym + Track intervals (6:45pm)
    {
      breakfast:   'Porridge with chia seeds, blueberries, and almond butter',
      lunch:       '🍋 Ceviche (leftover from Tuesday)',
      dinner:      'Baked salmon with sweet potato mash and tenderstem broccoli — cook 2 portions',
      snacks:      ['Banana', 'Trail mix (oats, nuts, dried cranberries)', 'Hummus + veggie sticks'],
      preWorkout:  'Toast with jam or banana 2h before track intervals',
      postWorkout: 'Protein shake or chicken + rice within 30 min',
    },
    // Thursday — REST (office day)
    {
      breakfast:   'Smoothie bowl — banana, spinach, protein powder, topped with granola and mango',
      lunch:       'Baked salmon with sweet potato (leftover from Wednesday)',
      dinner:      'Chicken stir-fry with brown rice, pak choi, edamame, and ginger-soy sauce — cook 2 portions',
      snacks:      ['Banana + walnuts', 'Rice cakes', 'Dark chocolate (2 squares)'],
      preWorkout:  'N/A — rest day',
      postWorkout: 'N/A',
    },
    // Friday — Sauna (8–9am) + Yoga
    {
      breakfast:   'Veggie omelette — eggs, spinach, cherry tomatoes, feta, wholegrain toast',
      lunch:       'Chicken stir-fry (leftover from Thursday)',
      dinner:      'Cod en papillote — lemon, capers, cherry tomatoes, new potatoes — cook 2 portions',
      snacks:      ['Fruit salad', 'Almonds + dried apricots', 'Banana'],
      preWorkout:  'N/A — yoga day',
      postWorkout: 'N/A',
    },
    // Saturday — Pure Gym legs (7–8am) + Yoga
    {
      breakfast:   'Bagel with peanut butter and banana',
      lunch:       'Cod en papillote (leftover from Friday)',
      dinner:      'Salmon pasta with pesto, cherry tomatoes, rocket, and pine nuts — cook 2 portions',
      snacks:      ['Greek yoghurt with honey', 'Mixed nuts', 'Banana'],
      preWorkout:  'Banana or energy bar before gym',
      postWorkout: 'Protein shake or Greek yoghurt + granola',
    },
    // Sunday — Long run (morning)
    {
      breakfast:   'Avocado and poached eggs on sourdough (eat 2h before run)',
      lunch:       'Salmon pasta (leftover from Saturday) — perfect post-run recovery carbs',
      dinner:      'Vegetable and chickpea tagine with couscous and natural yoghurt — cook 2 portions (carries into next week)',
      snacks:      ['Gels/dates every 45 min on the run', 'Chocolate milk immediately post-run', 'Banana + nut butter'],
      preWorkout:  'Avocado + eggs on sourdough 2h before. Water + electrolytes.',
      postWorkout: 'Chocolate milk within 20 min, then salmon pasta within 2h.',
    },
    ],
    groceryList: {
      protein: [
        'Eggs (18)',
        'Fresh white fish — sea bass, cod, or bream (350–400g, for ceviche)',
        'Salmon fillets (4 — baked salmon on Wed + pasta on Sat)',
        'Cod fillets (2 — en papillote on Fri)',
        'Chicken breast (500g — quinoa bowl Mon + stir-fry Thu)',
        'Feta (200g — shakshuka + omelette)',
        'Greek yoghurt (500g, full-fat)',
        'Natural yoghurt (small pot, for tagine)',
        'Parmesan (block or pre-grated)',
      ],
      carbs: [
        'Rolled oats (large bag)',
        'Sourdough (1 large loaf)',
        'Wholegrain bread (small loaf, for omelette toast)',
        'Bagels (4)',
        'Brown rice (500g)',
        'Quinoa (200g)',
        'Pasta (wholegrain, 300g)',
        'Couscous (200g)',
        'New potatoes (500g)',
        'Sweet potatoes (4)',
        'Granola (500g)',
        'Plantain chips (1 bag, for ceviche)',
      ],
      fatsAndNuts: [
        'Almond butter',
        'Peanut butter',
        'Avocados (3–4)',
        'Pine nuts (small bag)',
        'Mixed nuts (150g)',
        'Walnuts (small bag)',
        'Olive oil',
        'Sesame oil (small bottle)',
        'Dark chocolate 70%+ (1 bar)',
      ],
      fruitsAndVeg: [
        'Bananas (bunch)',
        'Blueberries (punnet)',
        'Limes (8 — key for ceviche)',
        'Orange (1)',
        'Lemons (3)',
        'Cherry tomatoes (2 punnets)',
        'Baby spinach (large bag)',
        'Tenderstem broccoli (1 pack)',
        'Pak choi (2 heads)',
        'Red peppers (2) and mixed peppers (2)',
        'Red onions (3)',
        'Onions (2)',
        'Cucumber (1)',
        'Rocket (bag)',
        'Mango (1, fresh or frozen, for smoothie bowl)',
        'Fresh ginger (thumb-sized piece)',
        'Fresh chilli (2)',
        'Fresh coriander (1 bunch)',
        'Medjool dates (pack)',
      ],
      storecupboard: [
        'Tinned chickpeas (3 tins)',
        'Tinned tomatoes (2 tins)',
        'Pesto (jar)',
        'Capers (small jar)',
        'Soy sauce',
        'Tahini',
        'Honey',
        'Chia seeds',
        'Stock cubes',
        'Garlic (2 bulbs)',
        'Cumin, smoked paprika, coriander, cinnamon — check stock',
        'Hummus',
        'Crusty bread (1 small loaf, for shakshuka dipping)',
      ],
      sportsNutrition: [
        'Energy gels (6–8, for Sunday long run)',
        'Electrolyte tablets or powder',
      ],
    },
  },

  '2026-04-20': { days: [
    // Monday — Run Easy
    {
      breakfast:   'Porridge with banana and honey (use up the oats)',
      lunch:       'Black bean salad — black beans, cucumber, cherry tomatoes, lime dressing. Crisps on the side',
      dinner:      'Curry (1/4) with rice',
      snacks:      ['Banana', 'Handful of nuts', 'Fruit'],
      preWorkout:  'Oats or banana 45 min before run',
      postWorkout: 'Greek yoghurt or tuna + rice',
    },
    // Tuesday — Gym Strength
    {
      breakfast:   'Granola with Greek yoghurt and berries',
      lunch:       'Tuna or chicken protein salad — mixed leaves, chickpeas, cucumber, lemon dressing. Crisps',
      dinner:      'Curry (2/4) with rice',
      snacks:      ['Boiled egg', 'Apple', 'Handful of nuts'],
      preWorkout:  'Oat bar or banana 45 min before gym',
      postWorkout: 'Protein shake or Greek yoghurt + granola',
    },
    // Wednesday — Run Easy
    {
      breakfast:   'Oats with chia seeds and almond butter',
      lunch:       'Black bean bowl — black beans, avocado, salsa, mixed leaves. Crisps on the side',
      dinner:      'Spaghetti with tomato and lentil sauce',
      snacks:      ['Banana', 'Rice cakes', 'Fruit'],
      preWorkout:  'Toast with jam or banana before run',
      postWorkout: 'Tuna + pasta or Greek yoghurt',
    },
    // Thursday — Gym Upper/Core
    {
      breakfast:   'Bagel with cream cheese and smoked salmon (or PB + banana)',
      lunch:       'Boiled egg salad — eggs, mixed leaves, roasted chickpeas, feta, pumpkin seeds. Crisps',
      dinner:      'Sweet and sour dish (1–2 servings) with rice or noodles',
      snacks:      ['Greek yoghurt', 'Banana', 'Dark chocolate'],
      preWorkout:  'Banana or energy bar before gym',
      postWorkout: 'Eggs on toast or protein shake',
    },
    // Friday — Tempo Run
    {
      breakfast:   'Bagel with peanut butter and banana (pre-run fuel if morning run)',
      lunch:       'Tuna and black bean salad — tuna, black beans, red onion, corn, lime. Crisps',
      dinner:      'Sweet and sour (remaining) or curry (3/4)',
      snacks:      ['Banana', 'Almonds', 'Medjool dates'],
      preWorkout:  'Bagel + PB or banana 60 min before tempo run',
      postWorkout: 'Recovery shake or chicken + rice within 30 min',
    },
    // Saturday — Long Run (15km+)
    {
      breakfast:   'Bagel with peanut butter and banana — eat 2h before the long run',
      lunch:       'Post-run recovery: spaghetti with tuna or chicken stirred through, olive oil, garlic, parmesan',
      dinner:      'Curry (4/4) — final one, well earned!',
      snacks:      ['Gels or dates every 45 min on the run', 'Chocolate milk immediately post-run', 'Banana + nut butter'],
      preWorkout:  'Bagel + PB + banana 2h before. Water + electrolytes.',
      postWorkout: 'Chocolate milk within 20 min, then big pasta recovery meal.',
    },
    // Sunday — Yoga / Rest
    {
      breakfast:   'Granola with yoghurt and fresh fruit — easy, no fuss',
      lunch:       'Light salad with whatever\'s left — boiled egg or tin of fish. Finish off the crisps',
      dinner:      'Spaghetti aglio e olio — garlic, olive oil, chilli, parmesan. Simple and good',
      snacks:      ['Fresh fruit', 'Dark chocolate', 'Cashews'],
      preWorkout:  'N/A — rest or yoga day',
      postWorkout: 'N/A',
    },
    ],
  },
};

// Returns the ISO date string for the Monday of a given week
function getMondayKey(date) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7; // Mon=0
  d.setDate(d.getDate() - day);
  return d.toISOString().slice(0, 10);
}

// ─── Macros by session type ──────────────────────────────────────────────────

const MACROS = {
  'run-long':      { carbs: 'HIGH (7–10g/kg)',  protein: 'Moderate (1.6g/kg)', fat: 'Low',      calories: 'High',         focus: 'Carb load day before. Carb-rich breakfast. Fuel every 45 min on run with gels/dates.' },
  'run-tempo':     { carbs: 'HIGH (6–8g/kg)',   protein: 'Moderate (1.6g/kg)', fat: 'Moderate', calories: 'Moderate-High', focus: 'Carb-rich breakfast 2h before. Recovery protein + carbs within 30 min after.' },
  'run-intervals': { carbs: 'HIGH (6–8g/kg)',   protein: 'High (1.8g/kg)',     fat: 'Moderate', calories: 'Moderate-High', focus: 'Similar to tempo. Protein priority post-session for muscle repair.' },
  'run-easy':      { carbs: 'MODERATE (5–6g/kg)',protein: 'Moderate (1.6g/kg)',fat: 'Moderate', calories: 'Moderate',      focus: 'Good base day. Balanced meals. No need to over-carb.' },
  'gym':           { carbs: 'MODERATE (4–5g/kg)',protein: 'HIGH (2g/kg)',       fat: 'Moderate', calories: 'Moderate',      focus: 'Protein priority. Leucine-rich sources (chicken, fish, eggs, legumes). Carbs around workout.' },
  'yoga':          { carbs: 'LOW-MOD (3–4g/kg)', protein: 'Moderate (1.4g/kg)',fat: 'Moderate', calories: 'Low-Moderate',  focus: 'Light day. Focus on anti-inflammatory foods — oily fish, leafy greens, turmeric.' },
  'rest':          { carbs: 'LOW (3g/kg)',       protein: 'Moderate (1.4g/kg)', fat: 'Moderate', calories: 'Low-Moderate',  focus: 'Recovery day. Anti-inflammatory focus. No need to force carbs.' },
};

// ─── Meal Plans ──────────────────────────────────────────────────────────────
// Rotated by day of week (0=Mon…6=Sun) so every day feels different.
// No red meat, no pork. Chicken and fish fine.

const MEAL_PLANS = [
  // Monday
  {
    breakfast: 'Overnight oats with banana, almond butter, and a drizzle of honey',
    lunch:     'Grilled chicken and quinoa bowl with roasted peppers, cucumber, and tahini dressing',
    dinner:    'Baked salmon with sweet potato mash and steamed tenderstem broccoli',
    snacks:    ['Greek yoghurt with berries', 'Handful of mixed nuts', 'Rice cakes with almond butter'],
    preWorkout:'Banana + espresso (30–60 min before)',
    postWorkout:'Protein shake or chicken + rice within 30 min',
  },
  // Tuesday
  {
    breakfast: 'Scrambled eggs on sourdough toast with avocado and cherry tomatoes',
    lunch:     'Tuna niçoise salad — tuna, boiled eggs, green beans, olives, new potatoes',
    dinner:    'Chicken stir-fry with brown rice, pak choi, edamame, and ginger-soy sauce',
    snacks:    ['Apple + peanut butter', 'Boiled egg', 'Medjool dates (3–4)'],
    preWorkout:'Oat bar or banana 45 min before',
    postWorkout:'Chocolate milk or Greek yoghurt + granola',
  },
  // Wednesday
  {
    breakfast: 'Porridge with chia seeds, blueberries, and a spoon of almond butter',
    lunch:     'Smoked mackerel on rye with cream cheese, cucumber, and dill',
    dinner:    'Turkey mince and lentil dhal with brown rice and spinach',
    snacks:    ['Edamame beans', 'Trail mix (oats, nuts, dried cranberries)', 'Hummus + veggie sticks'],
    preWorkout:'Toast with jam + glass of OJ',
    postWorkout:'Tuna + pasta or protein shake',
  },
  // Thursday
  {
    breakfast: 'Smoothie bowl — banana, spinach, protein powder, topped with granola and mango',
    lunch:     'Chicken caesar wrap (no croutons) with romaine, parmesan, and Greek yoghurt dressing',
    dinner:    'Cod en papillote with lemon, capers, cherry tomatoes, and new potatoes',
    snacks:    ['Banana + walnuts', 'Rice cakes with cottage cheese', 'Dark chocolate (2 squares)'],
    preWorkout:'Energy ball (oats + peanut butter + honey)',
    postWorkout:'Eggs + toast or Greek yoghurt',
  },
  // Friday
  {
    breakfast: 'Veggie omelette — eggs, spinach, cherry tomatoes, feta, wholegrain toast',
    lunch:     'Prawn and avocado rice bowl with sesame dressing and pickled ginger',
    dinner:    'Baked chicken thighs with roasted root vegetables and lentil soup',
    snacks:    ['Protein bar', 'Fruit salad', 'Almonds + dried apricots'],
    preWorkout:'Banana + coffee or isotonic drink',
    postWorkout:'Chicken + sweet potato or recovery shake',
  },
  // Saturday (usually long run day)
  {
    breakfast: 'Bagel with peanut butter and banana (2h before long run)',
    lunch:     'Post-run recovery: large rice bowl with grilled chicken, avocado, and black beans',
    dinner:    'Salmon pasta with pesto, cherry tomatoes, rocket, and pine nuts',
    snacks:    ['Gels/dates/dried mango during run (every 45 min)', 'Chocolate milk immediately post-run', 'Banana + nut butter'],
    preWorkout:'Bagel/toast with peanut butter, 2h before. Water + electrolytes.',
    postWorkout:'Chocolate milk within 20 min, then proper meal within 2h.',
  },
  // Sunday (yoga/rest)
  {
    breakfast: 'Avocado and poached eggs on sourdough with smoked salmon',
    lunch:     'Large mixed salad — grilled chicken, roasted chickpeas, quinoa, feta, pumpkin seeds',
    dinner:    'Vegetable and chickpea tagine with couscous and natural yoghurt',
    snacks:    ['Fresh fruit', 'Dark chocolate', 'Handful of cashews'],
    preWorkout:'N/A — rest or yoga day',
    postWorkout:'N/A',
  },
];

// ─── Hydration guidance ──────────────────────────────────────────────────────

function getHydration(sessionType) {
  const base = {
    'run-long':      '500ml 2h before. 400–600ml/hr on run. 500ml + electrolytes post-run per 0.5kg weight lost.',
    'run-tempo':     '400ml pre-run. Small sips if over 60 min. 500ml post.',
    'run-intervals': '400ml pre-run. 500ml post with electrolytes.',
    'run-easy':      '300–400ml pre-run. Normal intake rest of day.',
    'gym':           '400ml during session. Normal daily intake (35ml/kg body weight).',
    'yoga':          'Normal intake. Herbal tea welcome.',
    'rest':          'Normal daily intake (35ml/kg body weight). Coconut water if muscle soreness.',
  };
  return base[sessionType] || base['run-easy'];
}

// ─── Race fuelling notes ──────────────────────────────────────────────────────

function getRaceFuelling(phase) {
  if (phase.name.includes('Kenya') || phase.name === 'Ultra Base Building') {
    return 'Ultra fuelling: train gut to take 60–90g carbs/hr. Mix gels, real food (dates, rice balls, banana), and electrolytes. Eat before you\'re hungry. Sodium critical in heat — 500–1000mg/hr in hot conditions.';
  }
  if (phase.name.includes('Marathon')) {
    return 'Marathon fuelling: target 60g carbs/hr. Test gel brands in training. Take a gel every 45 min from 16km. Don\'t try anything new on race day. Practice race-morning breakfast.';
  }
  return 'Build your gut tolerance now. Practice eating and running — introduce gels on long runs.';
}

// ─── Weekly Grocery List Overrides ──────────────────────────────────────────
// Keyed by ISO week start date (Monday, YYYY-MM-DD).
// When present, replaces the default grocery list for that week.

const GROCERY_OVERRIDES = {
  '2026-06-08': {
    protein: [
      'Eggs (18)',
      'Fresh white fish — sea bass, cod, or bream (350–400g, for ceviche)',
      'Salmon fillets (4 — baked salmon on Wed + pasta on Sat)',
      'Cod fillets (2 — en papillote on Fri)',
      'Chicken breast (500g — quinoa bowl Mon + stir-fry Thu)',
      'Feta (200g — shakshuka + omelette)',
      'Greek yoghurt (500g, full-fat)',
      'Natural yoghurt (small pot, for tagine)',
      'Parmesan (block or pre-grated)',
    ],
    carbs: [
      'Rolled oats (large bag)',
      'Sourdough (1 large loaf)',
      'Wholegrain bread (small loaf, for omelette toast)',
      'Bagels (4)',
      'Brown rice (500g)',
      'Quinoa (200g)',
      'Pasta (wholegrain, 300g)',
      'Couscous (200g)',
      'New potatoes (500g)',
      'Sweet potatoes (4)',
      'Granola (500g)',
      'Plantain chips (1 bag, for ceviche)',
    ],
    fatsAndNuts: [
      'Almond butter',
      'Peanut butter',
      'Avocados (3–4)',
      'Pine nuts (small bag)',
      'Mixed nuts (150g)',
      'Walnuts (small bag)',
      'Olive oil',
      'Sesame oil (small bottle)',
      'Dark chocolate 70%+ (1 bar)',
    ],
    fruitsAndVeg: [
      'Bananas (bunch)',
      'Blueberries (punnet)',
      'Limes (8 — key for ceviche)',
      'Orange (1)',
      'Lemons (3)',
      'Cherry tomatoes (2 punnets)',
      'Baby spinach (large bag)',
      'Tenderstem broccoli (1 pack)',
      'Pak choi (2 heads)',
      'Red peppers (2) and mixed peppers (2)',
      'Red onions (3)',
      'Onions (2)',
      'Cucumber (1)',
      'Rocket (bag)',
      'Mango (1, fresh or frozen, for smoothie bowl)',
      'Fresh ginger (thumb-sized piece)',
      'Fresh chilli (2)',
      'Fresh coriander (1 bunch)',
      'Medjool dates (pack)',
    ],
    storecupboard: [
      'Tinned chickpeas (3 tins)',
      'Tinned tomatoes (2 tins)',
      'Pesto (jar)',
      'Capers (small jar)',
      'Soy sauce',
      'Tahini',
      'Honey',
      'Chia seeds',
      'Stock cubes',
      'Garlic (2 bulbs)',
      'Cumin, smoked paprika, coriander, cinnamon — check stock',
      'Hummus',
      'Crusty bread (1 small loaf, for shakshuka dipping)',
    ],
    sportsNutrition: [
      'Energy gels (6–8, for Sunday long run)',
      'Electrolyte tablets or powder',
    ],
  },
};

// ─── Weekly Grocery List ──────────────────────────────────────────────────────

function getGroceryList(date = new Date()) {
  const mondayKey = getMondayKey(date);
  // Prefer grocery list embedded in the weekly override (single source of truth)
  const weekOverride = WEEKLY_OVERRIDES[mondayKey];
  if (weekOverride?.groceryList) return weekOverride.groceryList;
  // Fallback: legacy separate GROCERY_OVERRIDES (deprecated)
  if (GROCERY_OVERRIDES[mondayKey]) return GROCERY_OVERRIDES[mondayKey];
  return {
    protein: [
      'Chicken breast or thighs (1kg)',
      'Salmon fillets (4 portions)',
      'Tuna (tinned, 4 tins)',
      'Mackerel (smoked, 2 packs)',
      'Eggs (12)',
      'Greek yoghurt (500g, full-fat)',
      'Cottage cheese (1 tub)',
      'Protein powder (if needed)',
    ],
    carbs: [
      'Rolled oats (large bag)',
      'Sourdough or wholegrain bread (1 loaf)',
      'Brown rice (500g)',
      'Quinoa (300g)',
      'Sweet potatoes (4–5)',
      'New potatoes (500g)',
      'Pasta (wholegrain, 500g)',
      'Bagels (4)',
      'Rice cakes (1 pack)',
    ],
    fatsAndNuts: [
      'Almond butter (1 jar)',
      'Peanut butter (1 jar)',
      'Avocados (3–4)',
      'Mixed nuts (150g)',
      'Walnuts (small bag)',
      'Olive oil',
      'Dark chocolate 70%+ (1 bar)',
    ],
    fruitsAndVeg: [
      'Bananas (bunch)',
      'Berries (blueberries/strawberries)',
      'Apples (4)',
      'Cherry tomatoes (punnet)',
      'Baby spinach (large bag)',
      'Broccoli/tenderstem',
      'Peppers (3 mixed)',
      'Cucumber',
      'Lemons (4)',
      'Medjool dates (pack — for running fuel)',
    ],
    storecupboard: [
      'Tinned chickpeas (2 tins)',
      'Tinned lentils (2 tins)',
      'Black beans (1 tin)',
      'Hummus',
      'Tahini',
      'Soy sauce',
      'Coconut milk (1 tin)',
      'Stock cubes',
      'Turmeric, ginger, cumin (if running low)',
    ],
    sportsNutrition: [
      'Energy gels (6–8, for long runs)',
      'Electrolyte tablets or powder',
      'Isotonic drink powder (optional)',
    ],
  };
}

// ─── Public API ──────────────────────────────────────────────────────────────

function getNutritionPlan(today = new Date()) {
  const training  = getTrainingPlan(today);
  const sessionType = training.today.type;
  const macros    = MACROS[sessionType] || MACROS['run-easy'];
  const dayIndex  = (today.getDay() + 6) % 7; // Mon=0

  // Check for a weekly override first
  const mondayKey = getMondayKey(today);
  const overrideWeek = WEEKLY_OVERRIDES[mondayKey];
  const meals = overrideWeek ? overrideWeek.days[dayIndex] : MEAL_PLANS[dayIndex];
  const hydration = getHydration(sessionType);
  const raceFuelling = getRaceFuelling(training.phase);

  return {
    sessionType,
    macros,
    meals,
    hydration,
    raceFuelling,
    groceryList: getGroceryList(),
  };
}

// ─── Weekly Meal Summary ─────────────────────────────────────────────────────
// Returns an array of 7 objects (Mon–Sun) for the week starting at `weekStart`.
// Each object: { dayName, date, breakfast, lunch, dinner }

function getWeeklyMeals(weekStart = new Date()) {
  // Ensure we start from Monday
  const monday = new Date(weekStart);
  const dayOff = (monday.getDay() + 6) % 7;
  monday.setDate(monday.getDate() - dayOff);

  const mondayKey = getMondayKey(monday);
  const overrideWeek = WEEKLY_OVERRIDES[mondayKey];

  const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const result = [];

  for (let i = 0; i < 7; i++) {
    const day = new Date(monday);
    day.setDate(monday.getDate() + i);
    const meals = (overrideWeek ? overrideWeek.days[i] : null) || MEAL_PLANS[i];
    result.push({
      dayName: DAY_NAMES[i],
      date: day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
      breakfast: meals.breakfast,
      lunch: meals.lunch,
      dinner: meals.dinner,
    });
  }

  return result;
}

module.exports = { getNutritionPlan, getGroceryList, getWeeklyMeals };

// ─── Self-test ───────────────────────────────────────────────────────────────
if (require.main === module) {
  const plan = getNutritionPlan(new Date());
  console.log('\n🥗 Nutrition Plan\n');
  console.log('Session type:', plan.sessionType);
  console.log('\nMacros:');
  console.log('  Carbs:   ', plan.macros.carbs);
  console.log('  Protein: ', plan.macros.protein);
  console.log('  Focus:   ', plan.macros.focus);
  console.log('\nMeals:');
  console.log('  Breakfast: ', plan.meals.breakfast);
  console.log('  Lunch:     ', plan.meals.lunch);
  console.log('  Dinner:    ', plan.meals.dinner);
  console.log('  Pre-workout:', plan.meals.preWorkout);
  console.log('  Post-workout:', plan.meals.postWorkout);
  console.log('\nHydration:', plan.hydration);
  console.log('\nRace fuelling note:', plan.raceFuelling);
}
