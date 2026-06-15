'use strict';

/**
 * Integration tests for the Recipe Box API.
 *
 * Exercises the full HTTP stack (Express routes -> db.js -> logic.js) using
 * supertest against an app built over an in-memory SQLite database, so each
 * test run is isolated and leaves no files behind.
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

/** A valid recipe payload used across tests. */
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

/** Create a recipe via the API and return its body.data. */
async function createRecipe(payload = PANCAKES) {
  const res = await request(app).post('/recipes').send(payload);
  assert.equal(res.status, 201);
  return res.body.data;
}

// ---------------------------------------------------------------------------
// POST /recipes
// ---------------------------------------------------------------------------

test('POST /recipes creates a recipe with ingredients (201 + envelope)', async () => {
  const res = await request(app).post('/recipes').send(PANCAKES);

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.error, null);
  assert.ok(Number.isInteger(res.body.data.id));
  assert.equal(res.body.data.title, 'Pancakes');
  assert.equal(res.body.data.ingredients.length, 3);
  assert.ok(Number.isInteger(res.body.data.ingredients[0].id));
});

test('POST /recipes with empty title returns 400', async () => {
  const res = await request(app)
    .post('/recipes')
    .send({ ...PANCAKES, title: '' });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.data, null);
  assert.ok(typeof res.body.error === 'string' && res.body.error.length > 0);
});

test('POST /recipes with invalid servings returns 400', async () => {
  const res = await request(app)
    .post('/recipes')
    .send({ ...PANCAKES, servings: -2 });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

test('POST /recipes with malformed JSON returns 400', async () => {
  const res = await request(app)
    .post('/recipes')
    .set('Content-Type', 'application/json')
    .send('{ not valid json');

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

// ---------------------------------------------------------------------------
// GET /recipes  &  GET /recipes/:id
// ---------------------------------------------------------------------------

test('GET /recipes lists all recipes', async () => {
  await createRecipe();
  await createRecipe({ ...PANCAKES, title: 'Waffles' });

  const res = await request(app).get('/recipes');

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.length, 2);
});

test('GET /recipes/:id returns a single recipe', async () => {
  const created = await createRecipe();

  const res = await request(app).get(`/recipes/${created.id}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.data.title, 'Pancakes');
  assert.equal(res.body.data.ingredients.length, 3);
});

test('GET /recipes/:id for missing id returns 404', async () => {
  const res = await request(app).get('/recipes/9999');

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

test('GET /recipes/:id with non-numeric id returns 400', async () => {
  const res = await request(app).get('/recipes/abc');

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

// ---------------------------------------------------------------------------
// PUT /recipes/:id
// ---------------------------------------------------------------------------

test('PUT /recipes/:id updates fields and replaces ingredients', async () => {
  const created = await createRecipe();

  const res = await request(app)
    .put(`/recipes/${created.id}`)
    .send({
      title: 'Pancakes Deluxe',
      servings: 6,
      instructions: 'Mix, rest, fry.',
      ingredients: [{ name: 'Flour', quantity: 300, unit: 'g' }],
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.title, 'Pancakes Deluxe');
  assert.equal(res.body.data.servings, 6);
  assert.equal(res.body.data.ingredients.length, 1);
});

test('PUT /recipes/:id for missing id returns 404', async () => {
  const res = await request(app)
    .put('/recipes/9999')
    .send(PANCAKES);

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

// ---------------------------------------------------------------------------
// DELETE /recipes/:id
// ---------------------------------------------------------------------------

test('DELETE /recipes/:id removes a recipe', async () => {
  const created = await createRecipe();

  const del = await request(app).delete(`/recipes/${created.id}`);
  assert.equal(del.status, 200);
  assert.equal(del.body.success, true);
  assert.deepEqual(del.body.data, { deleted: true });

  const after = await request(app).get(`/recipes/${created.id}`);
  assert.equal(after.status, 404);
});

test('DELETE /recipes/:id for missing id returns 404', async () => {
  const res = await request(app).delete('/recipes/9999');

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

// ---------------------------------------------------------------------------
// GET /recipes/:id/scale
// ---------------------------------------------------------------------------

test('GET /recipes/:id/scale scales ingredient quantities', async () => {
  const created = await createRecipe(); // 4 servings, Flour 200g

  const res = await request(app)
    .get(`/recipes/${created.id}/scale`)
    .query({ servings: 6 });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.servings, 6);
  const flour = res.body.data.ingredients.find((i) => i.name === 'Flour');
  assert.equal(flour.quantity, 300); // 200 * (6/4)
});

test('GET /recipes/:id/scale with invalid servings returns 400', async () => {
  const created = await createRecipe();

  const res = await request(app)
    .get(`/recipes/${created.id}/scale`)
    .query({ servings: -1 });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

test('GET /recipes/:id/scale for missing recipe returns 404', async () => {
  const res = await request(app)
    .get('/recipes/9999/scale')
    .query({ servings: 2 });

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

// ---------------------------------------------------------------------------
// POST /shopping-list
// ---------------------------------------------------------------------------

test('POST /shopping-list aggregates ingredients across recipes', async () => {
  const a = await createRecipe({
    title: 'A',
    servings: 1,
    instructions: '',
    ingredients: [{ name: 'Flour', quantity: 100, unit: 'g' }],
  });
  const b = await createRecipe({
    title: 'B',
    servings: 1,
    instructions: '',
    ingredients: [
      { name: 'Flour', quantity: 50, unit: 'g' },
      { name: 'Sugar', quantity: 20, unit: 'g' },
    ],
  });

  const res = await request(app)
    .post('/shopping-list')
    .send({ recipeIds: [a.id, b.id] });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  const flour = res.body.data.find((i) => i.name.toLowerCase() === 'flour');
  assert.equal(flour.quantity, 150); // 100 + 50 merged on (name, unit)
});

test('POST /shopping-list skips unknown recipe ids', async () => {
  const a = await createRecipe({
    title: 'A',
    servings: 1,
    instructions: '',
    ingredients: [{ name: 'Flour', quantity: 100, unit: 'g' }],
  });

  const res = await request(app)
    .post('/shopping-list')
    .send({ recipeIds: [a.id, 9999] });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
});

test('POST /shopping-list with non-array recipeIds returns 400', async () => {
  const res = await request(app)
    .post('/shopping-list')
    .send({ recipeIds: 'nope' });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

// ---------------------------------------------------------------------------
// POST /shopping-list/export
// ---------------------------------------------------------------------------

test('POST /shopping-list/export returns CSV with header and aggregated rows', async () => {
  const a = await createRecipe({
    title: 'A',
    servings: 1,
    instructions: '',
    ingredients: [{ name: 'Flour', quantity: 100, unit: 'g' }],
  });
  const b = await createRecipe({
    title: 'B',
    servings: 1,
    instructions: '',
    ingredients: [
      { name: 'Flour', quantity: 50, unit: 'g' },
      { name: 'Sugar', quantity: 20, unit: 'g' },
    ],
  });

  const res = await request(app)
    .post('/shopping-list/export')
    .send({ recipeIds: [a.id, b.id] });

  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/csv/);
  assert.match(
    res.headers['content-disposition'],
    /attachment; filename="shopping-list\.csv"/
  );

  const lines = res.text.split('\r\n');
  assert.equal(lines[0], 'name,quantity,unit');
  // Body sorted by name -> Flour, Sugar
  assert.equal(lines[1], 'Flour,150,g');
  assert.equal(lines[2], 'Sugar,20,g');
  // Trailing CRLF per RFC 4180
  assert.equal(lines[lines.length - 1], '');
});

test('POST /shopping-list/export quotes fields with commas or quotes', async () => {
  const a = await createRecipe({
    title: 'Quote test',
    servings: 1,
    instructions: '',
    ingredients: [
      { name: 'Salt, kosher', quantity: 5, unit: 'g' },
      { name: 'Cheese "aged"', quantity: 30, unit: 'g' },
    ],
  });

  const res = await request(app)
    .post('/shopping-list/export')
    .send({ recipeIds: [a.id] });

  assert.equal(res.status, 200);
  assert.ok(res.text.includes('"Salt, kosher",5,g'));
  assert.ok(res.text.includes('"Cheese ""aged""",30,g'));
});

test('POST /shopping-list/export with non-array recipeIds returns 400', async () => {
  const res = await request(app)
    .post('/shopping-list/export')
    .send({ recipeIds: 'nope' });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

test('POST /shopping-list/export with empty recipeIds returns header-only CSV', async () => {
  const res = await request(app)
    .post('/shopping-list/export')
    .send({ recipeIds: [] });

  assert.equal(res.status, 200);
  assert.equal(res.text, 'name,quantity,unit\r\n');
});

// ---------------------------------------------------------------------------
// Unmatched routes
// ---------------------------------------------------------------------------

test('unknown route returns 404 envelope', async () => {
  const res = await request(app).get('/does-not-exist');

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});
