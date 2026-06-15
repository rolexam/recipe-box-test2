'use strict';

/**
 * Integration tests for tags: CRUD, recipe-tag assignment, and the
 * GET /recipes?tag=<name> filter.
 *
 * Same pattern as server.test.js: in-memory SQLite per test via createDb,
 * Express app built from server.createApp, supertest for HTTP.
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

const PANCAKES = {
  title: 'Pancakes',
  servings: 4,
  instructions: 'Mix and fry.',
  ingredients: [
    { name: 'Flour', quantity: 200, unit: 'g' },
    { name: 'Milk', quantity: 300, unit: 'ml' },
  ],
};

const SALAD = {
  title: 'Garden Salad',
  servings: 2,
  instructions: 'Toss.',
  ingredients: [{ name: 'Lettuce', quantity: 1, unit: 'head' }],
};

async function createRecipe(payload) {
  const res = await request(app).post('/recipes').send(payload);
  assert.equal(res.status, 201);
  return res.body.data;
}

async function createTag(name) {
  const res = await request(app).post('/tags').send({ name });
  assert.equal(res.status, 201);
  return res.body.data;
}

// ---------------------------------------------------------------------------
// POST /tags
// ---------------------------------------------------------------------------

test('POST /tags creates a tag (201 + envelope)', async () => {
  const res = await request(app).post('/tags').send({ name: 'breakfast' });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.error, null);
  assert.ok(Number.isInteger(res.body.data.id));
  assert.equal(res.body.data.name, 'breakfast');
});

test('POST /tags trims whitespace from name', async () => {
  const res = await request(app).post('/tags').send({ name: '  vegan  ' });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.name, 'vegan');
});

test('POST /tags with empty name returns 400', async () => {
  const res = await request(app).post('/tags').send({ name: '' });
  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.data, null);
});

test('POST /tags with missing name returns 400', async () => {
  const res = await request(app).post('/tags').send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

test('POST /tags with duplicate name returns 400', async () => {
  await createTag('lunch');
  const res = await request(app).post('/tags').send({ name: 'lunch' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /unique/);
});

// ---------------------------------------------------------------------------
// GET /tags
// ---------------------------------------------------------------------------

test('GET /tags returns [] when empty', async () => {
  const res = await request(app).get('/tags');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, []);
});

test('GET /tags lists all tags in id order', async () => {
  await createTag('a');
  await createTag('b');
  await createTag('c');

  const res = await request(app).get('/tags');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 3);
  assert.deepEqual(
    res.body.data.map((t) => t.name),
    ['a', 'b', 'c']
  );
});

// ---------------------------------------------------------------------------
// GET /tags/:id
// ---------------------------------------------------------------------------

test('GET /tags/:id returns the tag', async () => {
  const tag = await createTag('dinner');
  const res = await request(app).get(`/tags/${tag.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, tag);
});

test('GET /tags/:id with unknown id returns 404', async () => {
  const res = await request(app).get('/tags/9999');
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

test('GET /tags/:id with non-integer id returns 400', async () => {
  const res = await request(app).get('/tags/abc');
  assert.equal(res.status, 400);
});

// ---------------------------------------------------------------------------
// PUT /tags/:id
// ---------------------------------------------------------------------------

test('PUT /tags/:id renames a tag', async () => {
  const tag = await createTag('old-name');
  const res = await request(app)
    .put(`/tags/${tag.id}`)
    .send({ name: 'new-name' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.name, 'new-name');
  assert.equal(res.body.data.id, tag.id);
});

test('PUT /tags/:id with unknown id returns 404', async () => {
  const res = await request(app).put('/tags/9999').send({ name: 'whatever' });
  assert.equal(res.status, 404);
});

test('PUT /tags/:id can keep the same name (no-op rename)', async () => {
  const tag = await createTag('keep');
  const res = await request(app)
    .put(`/tags/${tag.id}`)
    .send({ name: 'keep' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.name, 'keep');
});

test('PUT /tags/:id colliding with another tag returns 400', async () => {
  await createTag('first');
  const second = await createTag('second');

  const res = await request(app)
    .put(`/tags/${second.id}`)
    .send({ name: 'first' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /unique/);
});

// ---------------------------------------------------------------------------
// DELETE /tags/:id
// ---------------------------------------------------------------------------

test('DELETE /tags/:id removes the tag', async () => {
  const tag = await createTag('temp');
  const del = await request(app).delete(`/tags/${tag.id}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.body.data, { deleted: true });

  const get = await request(app).get(`/tags/${tag.id}`);
  assert.equal(get.status, 404);
});

test('DELETE /tags/:id with unknown id returns 404', async () => {
  const res = await request(app).delete('/tags/9999');
  assert.equal(res.status, 404);
});

test('DELETE /tags/:id cascades to recipe_tags', async () => {
  const recipe = await createRecipe(PANCAKES);
  const tag = await createTag('breakfast');

  await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [tag.id] })
    .expect(200);

  await request(app).delete(`/tags/${tag.id}`).expect(200);

  const fresh = await request(app).get(`/recipes/${recipe.id}`).expect(200);
  assert.deepEqual(fresh.body.data.tags, []);
});

// ---------------------------------------------------------------------------
// PUT /recipes/:id/tags  (assign tags to a recipe)
// ---------------------------------------------------------------------------

test('PUT /recipes/:id/tags attaches tags and returns the recipe', async () => {
  const recipe = await createRecipe(PANCAKES);
  const t1 = await createTag('breakfast');
  const t2 = await createTag('quick');

  const res = await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [t1.id, t2.id] });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.id, recipe.id);
  assert.equal(res.body.data.tags.length, 2);
  const names = res.body.data.tags.map((t) => t.name).sort();
  assert.deepEqual(names, ['breakfast', 'quick']);
});

test('PUT /recipes/:id/tags replaces the existing tag set', async () => {
  const recipe = await createRecipe(PANCAKES);
  const t1 = await createTag('one');
  const t2 = await createTag('two');
  const t3 = await createTag('three');

  await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [t1.id, t2.id] })
    .expect(200);

  const res = await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [t3.id] });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.tags.length, 1);
  assert.equal(res.body.data.tags[0].name, 'three');
});

test('PUT /recipes/:id/tags with empty array clears all tags', async () => {
  const recipe = await createRecipe(PANCAKES);
  const tag = await createTag('breakfast');

  await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [tag.id] })
    .expect(200);

  const res = await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [] });

  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.tags, []);
});

test('PUT /recipes/:id/tags deduplicates repeated ids', async () => {
  const recipe = await createRecipe(PANCAKES);
  const tag = await createTag('x');

  const res = await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [tag.id, tag.id, tag.id] });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.tags.length, 1);
});

test('PUT /recipes/:id/tags with unknown recipe returns 404', async () => {
  const tag = await createTag('x');
  const res = await request(app)
    .put('/recipes/9999/tags')
    .send({ tagIds: [tag.id] });
  assert.equal(res.status, 404);
});

test('PUT /recipes/:id/tags referencing unknown tag returns 400', async () => {
  const recipe = await createRecipe(PANCAKES);
  const res = await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [9999] });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /does not exist/);
});

test('PUT /recipes/:id/tags with non-array tagIds returns 400', async () => {
  const recipe = await createRecipe(PANCAKES);
  const res = await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: 'breakfast' });
  assert.equal(res.status, 400);
});

test('PUT /recipes/:id/tags with non-object body returns 400', async () => {
  const recipe = await createRecipe(PANCAKES);
  const res = await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send([]);
  assert.equal(res.status, 400);
});

// ---------------------------------------------------------------------------
// GET /recipes?tag=<name>
// ---------------------------------------------------------------------------

test('GET /recipes?tag= filters recipes by tag name', async () => {
  const breakfast = await createTag('breakfast');
  const dinner = await createTag('dinner');

  const pancakes = await createRecipe(PANCAKES);
  const salad = await createRecipe(SALAD);

  await request(app)
    .put(`/recipes/${pancakes.id}/tags`)
    .send({ tagIds: [breakfast.id] })
    .expect(200);
  await request(app)
    .put(`/recipes/${salad.id}/tags`)
    .send({ tagIds: [dinner.id] })
    .expect(200);

  const res = await request(app).get('/recipes?tag=breakfast');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
  assert.equal(res.body.data[0].title, 'Pancakes');
});

test('GET /recipes?tag= with no matches returns []', async () => {
  await createRecipe(PANCAKES);
  await createTag('lonely');

  const res = await request(app).get('/recipes?tag=lonely');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, []);
});

test('GET /recipes?tag= with unknown tag name returns []', async () => {
  await createRecipe(PANCAKES);

  const res = await request(app).get('/recipes?tag=nope');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, []);
});

test('GET /recipes (no tag query) still returns all recipes', async () => {
  await createRecipe(PANCAKES);
  await createRecipe(SALAD);

  const res = await request(app).get('/recipes');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 2);
});

test('GET /recipes?tag= with blank value returns 400', async () => {
  const res = await request(app).get('/recipes?tag=');
  assert.equal(res.status, 400);
});

test('GET /recipes payload exposes tags array on each recipe', async () => {
  const recipe = await createRecipe(PANCAKES);
  const tag = await createTag('breakfast');

  await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [tag.id] })
    .expect(200);

  const res = await request(app).get('/recipes');
  assert.equal(res.status, 200);
  assert.equal(res.body.data[0].tags.length, 1);
  assert.equal(res.body.data[0].tags[0].name, 'breakfast');
});

// ---------------------------------------------------------------------------
// Cascade: deleting a recipe removes its recipe_tags rows
// ---------------------------------------------------------------------------

test('DELETE /recipes/:id cascades recipe_tags but leaves tag intact', async () => {
  const recipe = await createRecipe(PANCAKES);
  const tag = await createTag('breakfast');

  await request(app)
    .put(`/recipes/${recipe.id}/tags`)
    .send({ tagIds: [tag.id] })
    .expect(200);

  await request(app).delete(`/recipes/${recipe.id}`).expect(200);

  const list = await request(app).get('/recipes?tag=breakfast').expect(200);
  assert.deepEqual(list.body.data, []);

  const tagStill = await request(app).get(`/tags/${tag.id}`).expect(200);
  assert.equal(tagStill.body.data.name, 'breakfast');
});
