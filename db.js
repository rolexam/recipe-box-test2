'use strict';

const Database = require('better-sqlite3');

/**
 * Recipe Box — Data Layer
 *
 * Factory that builds a repository over a SQLite database.
 * Pass ':memory:' as the filename for an in-memory database (tests).
 *
 * @param {string} [filename='recipes.db'] - SQLite file path, or ':memory:'.
 * @returns {object} repository object (see exported methods below).
 */
function createDb(filename = 'recipes.db') {
  const db = new Database(filename);
  db.pragma('foreign_keys = ON');
  initSchema(db);

  const statements = prepareStatements(db);

  return {
    createRecipe: (input) => createRecipe(db, statements, input),
    getRecipe: (id) => getRecipe(statements, id),
    listRecipes: (options) => listRecipes(statements, options),
    updateRecipe: (id, input) => updateRecipe(db, statements, id, input),
    deleteRecipe: (id) => deleteRecipe(statements, id),
    createTag: (input) => createTag(statements, input),
    getTag: (id) => getTag(statements, id),
    listTags: () => listTags(statements),
    updateTag: (id, input) => updateTag(statements, id, input),
    deleteTag: (id) => deleteTag(statements, id),
    setRecipeTags: (recipeId, tagIds) =>
      setRecipeTags(db, statements, recipeId, tagIds),
    close: () => db.close(),
  };
}

/**
 * Create tables (idempotent) and enforce foreign keys.
 */
function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      servings INTEGER NOT NULL,
      instructions TEXT
    );

    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      quantity REAL,
      unit TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_ingredients_recipe_id
      ON ingredients(recipe_id);

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS recipe_tags (
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (recipe_id, tag_id)
    );

    CREATE INDEX IF NOT EXISTS idx_recipe_tags_tag_id
      ON recipe_tags(tag_id);
  `);
}

/**
 * Pre-compile all parameterized statements once per connection.
 */
function prepareStatements(db) {
  return {
    insertRecipe: db.prepare(
      'INSERT INTO recipes (title, servings, instructions) VALUES (@title, @servings, @instructions)'
    ),
    insertIngredient: db.prepare(
      'INSERT INTO ingredients (recipe_id, name, quantity, unit) VALUES (@recipe_id, @name, @quantity, @unit)'
    ),
    selectRecipe: db.prepare('SELECT * FROM recipes WHERE id = ?'),
    selectAllRecipes: db.prepare('SELECT * FROM recipes ORDER BY id'),
    selectIngredients: db.prepare(
      'SELECT * FROM ingredients WHERE recipe_id = ? ORDER BY id'
    ),
    updateRecipeRow: db.prepare(
      'UPDATE recipes SET title = @title, servings = @servings, instructions = @instructions WHERE id = @id'
    ),
    deleteIngredients: db.prepare(
      'DELETE FROM ingredients WHERE recipe_id = ?'
    ),
    deleteRecipeRow: db.prepare('DELETE FROM recipes WHERE id = ?'),

    insertTag: db.prepare('INSERT INTO tags (name) VALUES (?)'),
    selectTag: db.prepare('SELECT * FROM tags WHERE id = ?'),
    selectTagByName: db.prepare('SELECT * FROM tags WHERE name = ?'),
    selectAllTags: db.prepare('SELECT * FROM tags ORDER BY id'),
    updateTagRow: db.prepare('UPDATE tags SET name = ? WHERE id = ?'),
    deleteTagRow: db.prepare('DELETE FROM tags WHERE id = ?'),

    selectTagsForRecipe: db.prepare(
      `SELECT t.id, t.name
         FROM tags t
         JOIN recipe_tags rt ON rt.tag_id = t.id
        WHERE rt.recipe_id = ?
        ORDER BY t.id`
    ),
    deleteRecipeTags: db.prepare(
      'DELETE FROM recipe_tags WHERE recipe_id = ?'
    ),
    insertRecipeTag: db.prepare(
      'INSERT INTO recipe_tags (recipe_id, tag_id) VALUES (?, ?)'
    ),

    selectRecipesByTagName: db.prepare(
      `SELECT r.*
         FROM recipes r
         JOIN recipe_tags rt ON rt.recipe_id = r.id
         JOIN tags t ON t.id = rt.tag_id
        WHERE t.name = ?
        ORDER BY r.id`
    ),
  };
}

// ---------------------------------------------------------------------------
// Validation (boundary)
// ---------------------------------------------------------------------------

/**
 * Validate recipe fields. Throws a clear Error on invalid input.
 * Does not mutate the input.
 */
function validateRecipeInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Recipe input must be an object.');
  }

  const { title, servings, ingredients } = input;

  if (typeof title !== 'string' || title.trim().length === 0) {
    throw new Error('Recipe title must be a non-empty string.');
  }

  if (!Number.isInteger(servings) || servings <= 0) {
    throw new Error('Recipe servings must be a positive integer.');
  }

  if (!Array.isArray(ingredients)) {
    throw new Error('Recipe ingredients must be an array.');
  }

  ingredients.forEach(validateIngredientInput);
}

/**
 * Validate a single ingredient. Throws a clear Error on invalid input.
 */
function validateIngredientInput(ingredient, index) {
  if (
    ingredient === null ||
    typeof ingredient !== 'object' ||
    Array.isArray(ingredient)
  ) {
    throw new Error(`Ingredient at index ${index} must be an object.`);
  }

  if (
    typeof ingredient.name !== 'string' ||
    ingredient.name.trim().length === 0
  ) {
    throw new Error(
      `Ingredient at index ${index} must have a non-empty name.`
    );
  }

  if (
    ingredient.quantity !== undefined &&
    ingredient.quantity !== null &&
    (typeof ingredient.quantity !== 'number' ||
      Number.isNaN(ingredient.quantity))
  ) {
    throw new Error(
      `Ingredient at index ${index} quantity must be a number when provided.`
    );
  }

  if (
    ingredient.unit !== undefined &&
    ingredient.unit !== null &&
    typeof ingredient.unit !== 'string'
  ) {
    throw new Error(
      `Ingredient at index ${index} unit must be a string when provided.`
    );
  }
}

// ---------------------------------------------------------------------------
// Normalization (immutable — always returns fresh objects)
// ---------------------------------------------------------------------------

/**
 * Build a normalized ingredient row for insertion (no id/recipe_id yet).
 */
function normalizeIngredient(ingredient) {
  return {
    name: ingredient.name,
    quantity:
      ingredient.quantity === undefined || ingredient.quantity === null
        ? null
        : ingredient.quantity,
    unit:
      ingredient.unit === undefined || ingredient.unit === null
        ? null
        : ingredient.unit,
  };
}

/**
 * Build a normalized recipe field set for insertion/update.
 */
function normalizeRecipeFields(input) {
  return {
    title: input.title,
    servings: input.servings,
    instructions:
      input.instructions === undefined || input.instructions === null
        ? null
        : input.instructions,
  };
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/**
 * Insert a recipe and its ingredients in a single transaction.
 * Returns the fully-formed recipe object.
 */
function createRecipe(db, statements, input) {
  validateRecipeInput(input);

  const fields = normalizeRecipeFields(input);
  const ingredients = input.ingredients.map(normalizeIngredient);

  const tx = db.transaction(() => {
    const result = statements.insertRecipe.run(fields);
    const recipeId = Number(result.lastInsertRowid);

    ingredients.forEach((ingredient) => {
      statements.insertIngredient.run({ recipe_id: recipeId, ...ingredient });
    });

    return recipeId;
  });

  const recipeId = tx();
  return getRecipe(statements, recipeId);
}

/**
 * Fetch a recipe and its ingredients, or null if not found.
 */
function getRecipe(statements, id) {
  const recipeId = normalizeId(id);
  const row = statements.selectRecipe.get(recipeId);
  if (!row) {
    return null;
  }
  return assembleRecipe(statements, row);
}

/**
 * Fetch all recipes (each with ingredients and tags).
 * @param {{ tag?: string }} [options] - Optional filter by tag name.
 */
function listRecipes(statements, options) {
  const filter = options || {};
  const rows =
    typeof filter.tag === 'string' && filter.tag.length > 0
      ? statements.selectRecipesByTagName.all(filter.tag)
      : statements.selectAllRecipes.all();
  return rows.map((row) => assembleRecipe(statements, row));
}

/**
 * Replace a recipe's fields and its entire ingredient set in a transaction.
 * Returns the updated recipe, or null if the id does not exist.
 */
function updateRecipe(db, statements, id, input) {
  const recipeId = normalizeId(id);
  validateRecipeInput(input);

  const fields = normalizeRecipeFields(input);
  const ingredients = input.ingredients.map(normalizeIngredient);

  const tx = db.transaction(() => {
    const updated = statements.updateRecipeRow.run({ id: recipeId, ...fields });
    if (updated.changes === 0) {
      return false;
    }

    statements.deleteIngredients.run(recipeId);
    ingredients.forEach((ingredient) => {
      statements.insertIngredient.run({ recipe_id: recipeId, ...ingredient });
    });

    return true;
  });

  const existed = tx();
  return existed ? getRecipe(statements, recipeId) : null;
}

/**
 * Delete a recipe (ingredients cascade). Returns true if a row was removed.
 */
function deleteRecipe(statements, id) {
  const recipeId = normalizeId(id);
  const result = statements.deleteRecipeRow.run(recipeId);
  return result.changes > 0;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Coerce/validate an id into a positive integer. Throws on invalid input.
 */
function normalizeId(id) {
  const numeric = typeof id === 'string' ? Number(id) : id;
  if (!Number.isInteger(numeric) || numeric <= 0) {
    throw new Error('Recipe id must be a positive integer.');
  }
  return numeric;
}

/**
 * Build the canonical recipe object shape from a recipe row.
 */
function assembleRecipe(statements, row) {
  const ingredients = statements.selectIngredients.all(row.id);
  const tags = statements.selectTagsForRecipe.all(row.id);
  return {
    id: row.id,
    title: row.title,
    servings: row.servings,
    instructions: row.instructions,
    ingredients: ingredients.map((ing) => ({
      id: ing.id,
      recipe_id: ing.recipe_id,
      name: ing.name,
      quantity: ing.quantity,
      unit: ing.unit,
    })),
    tags: tags.map((tag) => ({ id: tag.id, name: tag.name })),
  };
}

// ---------------------------------------------------------------------------
// Tag validation
// ---------------------------------------------------------------------------

/**
 * Validate a tag payload `{ name }`. Throws a clear Error on invalid input.
 */
function validateTagInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Tag input must be an object.');
  }
  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    throw new Error('Tag name must be a non-empty string.');
  }
}

/**
 * Validate an array of tag ids. Throws on invalid input.
 */
function validateTagIds(tagIds) {
  if (!Array.isArray(tagIds)) {
    throw new Error('tagIds must be an array.');
  }
  tagIds.forEach((id, index) => {
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(
        `tagIds[${index}] must be a positive integer.`
      );
    }
  });
}

// ---------------------------------------------------------------------------
// Tag operations
// ---------------------------------------------------------------------------

/**
 * Insert a new tag. Throws on duplicate name (unique constraint).
 */
function createTag(statements, input) {
  validateTagInput(input);
  const name = input.name.trim();

  if (statements.selectTagByName.get(name)) {
    throw new Error('Tag name must be unique.');
  }

  const result = statements.insertTag.run(name);
  const tagId = Number(result.lastInsertRowid);
  return { id: tagId, name };
}

/**
 * Fetch a tag by id, or null if not found.
 */
function getTag(statements, id) {
  const tagId = normalizeId(id);
  const row = statements.selectTag.get(tagId);
  if (!row) {
    return null;
  }
  return { id: row.id, name: row.name };
}

/**
 * List all tags.
 */
function listTags(statements) {
  const rows = statements.selectAllTags.all();
  return rows.map((row) => ({ id: row.id, name: row.name }));
}

/**
 * Rename a tag. Returns updated tag, or null if id does not exist.
 */
function updateTag(statements, id, input) {
  const tagId = normalizeId(id);
  validateTagInput(input);
  const name = input.name.trim();

  const existing = statements.selectTagByName.get(name);
  if (existing && existing.id !== tagId) {
    throw new Error('Tag name must be unique.');
  }

  const result = statements.updateTagRow.run(name, tagId);
  if (result.changes === 0) {
    return null;
  }
  return { id: tagId, name };
}

/**
 * Delete a tag (recipe_tags rows cascade). Returns true if a row was removed.
 */
function deleteTag(statements, id) {
  const tagId = normalizeId(id);
  const result = statements.deleteTagRow.run(tagId);
  return result.changes > 0;
}

/**
 * Replace the full tag set on a recipe with the given tag ids.
 * Returns the updated recipe, or null if the recipe does not exist.
 * Throws if any tag id does not exist.
 */
function setRecipeTags(db, statements, recipeId, tagIds) {
  const id = normalizeId(recipeId);
  validateTagIds(tagIds);

  const uniqueTagIds = Array.from(new Set(tagIds));

  const tx = db.transaction(() => {
    if (!statements.selectRecipe.get(id)) {
      return false;
    }

    uniqueTagIds.forEach((tagId) => {
      if (!statements.selectTag.get(tagId)) {
        throw new Error(`Tag ${tagId} does not exist.`);
      }
    });

    statements.deleteRecipeTags.run(id);
    uniqueTagIds.forEach((tagId) => {
      statements.insertRecipeTag.run(id, tagId);
    });
    return true;
  });

  const existed = tx();
  return existed ? getRecipe(statements, id) : null;
}

module.exports = { createDb };
