'use strict';

/**
 * Integration tests for GET /search?ingredient=<term>.
 *
 * Exercises the full HTTP stack (Express route -> db.js -> logic.js) using
 * supertest against an app built over an in-memory SQLite database, so each
 * test run is isolated and leaves no files behind.
 *
 * Contract under test:
 *   GET /search?ingredient=<term>
 *     -> 200 { success: true, data: [{ id, title }, ...], error: null }
 *        case-insensitive substring match on ingredient names; slim summaries
 *        ({ id, title } only); empty array when nothing matches.
 *     -> 400 { success: false, data: null, error: <string> }
 *        when the ingredient query param is missing or blank.
 */

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { createDb } = require('./db');
const { createApp } = require('./server');

let db;
let app;

beforeEach(() => {
  db = createDb(':memory:');
  app = createApp(db);
});

afterEach(() => {
  db.close();
});

/** Recipe payloads seeded across the search tests. */
const PANCAKES = {
  title: 'Pancakes',
  servings: 4,
  instructions: 'Mix and fry.',
  ingredients: [
    { name: 'Flour', quantity: 200, unit: 'g' },
    { name: 'Milk', quantity: 300, unit: 'ml' },
    { name: 'Egg', quantity: 2, unit: 'pcs' },
  ],
};

const OMELETTE = {
  title: 'Omelette',
  servings: 2,
  instructions: 'Whisk and fry.',
  ingredients: [
    { name: 'Egg', quantity: 3, unit: 'pcs' },
    { name: 'Butter', quantity: 10, unit: 'g' },
  ],
};

const SMOOTHIE = {
  title: 'Smoothie',
  servings: 1,
  instructions: 'Blend.',
  ingredients: [
    { name: 'Banana', quantity: 1, unit: 'pcs' },
    { name: 'Orange juice', quantity: 200, unit: 'ml' },
  ],
};

/** Create a recipe via the API and return its body.data. */
async function createRecipe(payload) {
  const res = await request(app).post('/recipes').send(payload);
  assert.equal(res.status, 201);
  return res.body.data;
}

/** Seed the three sample recipes; return their created bodies. */
async function seedRecipes() {
  const pancakes = await createRecipe(PANCAKES);
  const omelette = await createRecipe(OMELETTE);
  const smoothie = await createRecipe(SMOOTHIE);
  return { pancakes, omelette, smoothie };
}

// ---------------------------------------------------------------------------
// Matching + envelope shape
// ---------------------------------------------------------------------------

test('GET /search returns 200 success envelope with matching recipes', async () => {
  const { pancakes } = await seedRecipes();

  const res = await request(app).get('/search').query({ ingredient: 'Flour' });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.error, null);
  assert.ok(Array.isArray(res.body.data));
  assert.equal(res.body.data.length, 1);
  assert.deepEqual(res.body.data[0], { id: pancakes.id, title: 'Pancakes' });
});

test('GET /search results are slim summaries with ONLY id and title', async () => {
  await seedRecipes();

  const res = await request(app).get('/search').query({ ingredient: 'Egg' });

  assert.equal(res.status, 200);
  assert.ok(res.body.data.length >= 1);
  for (const item of res.body.data) {
    assert.deepEqual(
      Object.keys(item).sort(),
      ['id', 'title'],
      'each search result must expose only { id, title }'
    );
    // Explicitly ensure heavy recipe fields are not leaked.
    assert.equal(item.ingredients, undefined);
    assert.equal(item.servings, undefined);
    assert.equal(item.instructions, undefined);
  }
});

test('GET /search matches multiple recipes sharing an ingredient', async () => {
  const { pancakes, omelette } = await seedRecipes();

  const res = await request(app).get('/search').query({ ingredient: 'Egg' });

  assert.equal(res.status, 200);
  const ids = res.body.data.map((r) => r.id).sort((a, b) => a - b);
  assert.deepEqual(ids, [pancakes.id, omelette.id].sort((a, b) => a - b));
});

// ---------------------------------------------------------------------------
// Case-insensitive + substring matching
// ---------------------------------------------------------------------------

test('GET /search is case-insensitive', async () => {
  const { pancakes } = await seedRecipes();

  const res = await request(app).get('/search').query({ ingredient: 'fLoUr' });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
  assert.equal(res.body.data[0].id, pancakes.id);
});

test('GET /search matches on substrings of ingredient names', async () => {
  const { smoothie } = await seedRecipes();

  // 'juice' is a substring of the 'Orange juice' ingredient.
  const res = await request(app).get('/search').query({ ingredient: 'juice' });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
  assert.deepEqual(res.body.data[0], { id: smoothie.id, title: 'Smoothie' });
});

// ---------------------------------------------------------------------------
// Multi-ingredient recipe found by any one ingredient
// ---------------------------------------------------------------------------

test('GET /search finds a multi-ingredient recipe by any of its ingredients', async () => {
  const { pancakes } = await seedRecipes();

  for (const term of ['Flour', 'Milk', 'Egg']) {
    const res = await request(app).get('/search').query({ ingredient: term });
    assert.equal(res.status, 200, `term "${term}" should return 200`);
    const ids = res.body.data.map((r) => r.id);
    assert.ok(
      ids.includes(pancakes.id),
      `Pancakes should match ingredient "${term}"`
    );
  }
});

// ---------------------------------------------------------------------------
// No-match term
// ---------------------------------------------------------------------------

test('GET /search returns 200 with empty data when nothing matches', async () => {
  await seedRecipes();

  const res = await request(app)
    .get('/search')
    .query({ ingredient: 'unobtainium' });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.error, null);
  assert.deepEqual(res.body.data, []);
});

// ---------------------------------------------------------------------------
// Missing / blank ingredient -> 400 fail envelope
// ---------------------------------------------------------------------------

test('GET /search without an ingredient param returns 400 fail envelope', async () => {
  await seedRecipes();

  const res = await request(app).get('/search');

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.data, null);
  assert.ok(typeof res.body.error === 'string' && res.body.error.length > 0);
});

test('GET /search with a blank ingredient param returns 400 fail envelope', async () => {
  await seedRecipes();

  const res = await request(app).get('/search').query({ ingredient: '   ' });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.data, null);
  assert.ok(typeof res.body.error === 'string' && res.body.error.length > 0);
});
