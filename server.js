'use strict';

/**
 * Recipe Box — HTTP API layer (Express).
 *
 * Exposes an app factory, `createApp(db)`, so integration tests can inject an
 * in-memory repository built via `createDb(':memory:')`. The factory never
 * calls `app.listen` — wiring that to a port happens only when this file is run
 * directly (see the bottom of the module).
 *
 * The data layer (db.js) is synchronous (better-sqlite3) and the logic layer
 * (logic.js) is pure; both validate at their boundaries and throw `Error` on
 * bad input. This layer translates those into a consistent JSON envelope and
 * the right HTTP status codes (400 / 404 / 500).
 */

const path = require('path');
const express = require('express');
const { createDb } = require('./db');
const {
  scaleServings,
  buildShoppingList,
  toShoppingListCsv,
  searchRecipesByIngredient,
} = require('./logic');

const DEFAULT_PORT = 3000;

// ---------------------------------------------------------------------------
// Response envelope helpers (immutable — always fresh objects)
// ---------------------------------------------------------------------------

/**
 * Build a success envelope: { success: true, data, error: null }.
 * @param {*} data
 * @returns {{ success: true, data: *, error: null }}
 */
function ok(data) {
  return { success: true, data, error: null };
}

/**
 * Build a failure envelope: { success: false, data: null, error }.
 * @param {string} message
 * @returns {{ success: false, data: null, error: string }}
 */
function fail(message) {
  return { success: false, data: null, error: message };
}

// ---------------------------------------------------------------------------
// Boundary parsing / validation
// ---------------------------------------------------------------------------

/**
 * Error carrying an explicit HTTP status. Thrown by handlers/parsers so the
 * centralized error middleware can distinguish 400 vs 404 from unexpected 500s.
 */
class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/**
 * Parse a route `:id` param into a positive integer or throw a 400.
 * @param {string} raw
 * @returns {number}
 */
function parseId(raw) {
  const numeric = Number(raw);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    throw new HttpError(400, 'id must be a positive integer.');
  }
  return numeric;
}

/**
 * Parse a `?servings=N` query value into a positive finite number or throw 400.
 * @param {*} raw
 * @returns {number}
 */
function parseServings(raw) {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new HttpError(400, 'servings must be a positive number.');
  }
  return numeric;
}

/**
 * Parse a `?ingredient=<term>` query value into a non-blank string or throw 400.
 * @param {*} raw
 * @returns {string}
 */
function parseIngredient(raw) {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new HttpError(400, 'ingredient query parameter is required.');
  }
  return raw;
}

/**
 * Wrap a (req, res) handler so any thrown error is forwarded to the centralized
 * error middleware instead of crashing or leaking a stack trace.
 * @param {(req: object, res: object) => void} handler
 * @returns {(req: object, res: object, next: function) => void}
 */
function wrap(handler) {
  return (req, res, next) => {
    try {
      handler(req, res);
    } catch (error) {
      next(error);
    }
  };
}

// ---------------------------------------------------------------------------
// App factory
// ---------------------------------------------------------------------------

/**
 * Build a configured Express app over an injected repository.
 * Does NOT call app.listen — that is the caller's responsibility.
 *
 * @param {object} db - Repository from createDb (createRecipe, getRecipe,
 *   listRecipes, updateRecipe, deleteRecipe, ...).
 * @returns {object} a configured Express application.
 */
function createApp(db) {
  if (db === null || typeof db !== 'object') {
    throw new Error('createApp requires a db repository object.');
  }

  const app = express();
  app.use(express.json());

  // Serve the static frontend (public/) so the search UI is reachable at '/'.
  app.use(express.static(path.join(__dirname, 'public')));

  registerRecipeRoutes(app, db);
  registerTagRoutes(app, db);
  registerShoppingListRoutes(app, db);
  registerSearchRoutes(app, db);

  // Centralized error handling (must be registered last, 4 args).
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/**
 * Register CRUD + scale routes for /recipes.
 * @param {object} app
 * @param {object} db
 */
function registerRecipeRoutes(app, db) {
  app.post('/recipes', wrap((req, res) => {
    const recipe = db.createRecipe(req.body);
    res.status(201).json(ok(recipe));
  }));

  app.get('/recipes', wrap((req, res) => {
    const options = {};
    if (req.query.tag !== undefined) {
      if (typeof req.query.tag !== 'string' || req.query.tag.trim().length === 0) {
        throw new HttpError(400, 'tag query parameter must be a non-empty string.');
      }
      options.tag = req.query.tag;
    }
    res.status(200).json(ok(db.listRecipes(options)));
  }));

  app.get('/recipes/:id', wrap((req, res) => {
    const recipe = db.getRecipe(parseId(req.params.id));
    if (recipe === null) {
      throw new HttpError(404, 'Recipe not found.');
    }
    res.status(200).json(ok(recipe));
  }));

  app.get('/recipes/:id/scale', wrap((req, res) => {
    const recipe = db.getRecipe(parseId(req.params.id));
    if (recipe === null) {
      throw new HttpError(404, 'Recipe not found.');
    }
    const servings = parseServings(req.query.servings);
    res.status(200).json(ok(scaleServings(recipe, servings)));
  }));

  app.put('/recipes/:id', wrap((req, res) => {
    const recipe = db.updateRecipe(parseId(req.params.id), req.body);
    if (recipe === null) {
      throw new HttpError(404, 'Recipe not found.');
    }
    res.status(200).json(ok(recipe));
  }));

  app.delete('/recipes/:id', wrap((req, res) => {
    const deleted = db.deleteRecipe(parseId(req.params.id));
    if (!deleted) {
      throw new HttpError(404, 'Recipe not found.');
    }
    res.status(200).json(ok({ deleted: true }));
  }));

  app.put('/recipes/:id/tags', wrap((req, res) => {
    const body = req.body;
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'Request body must be an object.');
    }
    const recipe = db.setRecipeTags(parseId(req.params.id), body.tagIds);
    if (recipe === null) {
      throw new HttpError(404, 'Recipe not found.');
    }
    res.status(200).json(ok(recipe));
  }));
}

/**
 * Register CRUD routes for /tags.
 * @param {object} app
 * @param {object} db
 */
function registerTagRoutes(app, db) {
  app.post('/tags', wrap((req, res) => {
    const tag = db.createTag(req.body);
    res.status(201).json(ok(tag));
  }));

  app.get('/tags', wrap((req, res) => {
    res.status(200).json(ok(db.listTags()));
  }));

  app.get('/tags/:id', wrap((req, res) => {
    const tag = db.getTag(parseId(req.params.id));
    if (tag === null) {
      throw new HttpError(404, 'Tag not found.');
    }
    res.status(200).json(ok(tag));
  }));

  app.put('/tags/:id', wrap((req, res) => {
    const tag = db.updateTag(parseId(req.params.id), req.body);
    if (tag === null) {
      throw new HttpError(404, 'Tag not found.');
    }
    res.status(200).json(ok(tag));
  }));

  app.delete('/tags/:id', wrap((req, res) => {
    const deleted = db.deleteTag(parseId(req.params.id));
    if (!deleted) {
      throw new HttpError(404, 'Tag not found.');
    }
    res.status(200).json(ok({ deleted: true }));
  }));
}

/**
 * Register the /shopping-list route.
 * @param {object} app
 * @param {object} db
 */
function registerShoppingListRoutes(app, db) {
  app.post('/shopping-list', wrap((req, res) => {
    const recipeIds = parseRecipeIdsBody(req.body);
    const list = buildShoppingList(recipeIds, (id) => db.getRecipe(id));
    res.status(200).json(ok(list));
  }));

  app.post('/shopping-list/export', wrap((req, res) => {
    const recipeIds = parseRecipeIdsBody(req.body);
    const list = buildShoppingList(recipeIds, (id) => db.getRecipe(id));
    const csv = toShoppingListCsv(list);
    res.status(200);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="shopping-list.csv"');
    res.send(csv);
  }));
}

/**
 * Validate and extract `recipeIds` from a request body shared by the JSON and
 * CSV-export shopping-list endpoints.
 * @param {*} body
 * @returns {Array<number|string>}
 */
function parseRecipeIdsBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be an object.');
  }
  if (!Array.isArray(body.recipeIds)) {
    throw new HttpError(400, 'recipeIds must be an array.');
  }
  return body.recipeIds;
}

/**
 * Register the /search route (search recipes by ingredient).
 * @param {object} app
 * @param {object} db
 */
function registerSearchRoutes(app, db) {
  app.get('/search', wrap((req, res) => {
    const ingredient = parseIngredient(req.query.ingredient);
    const result = searchRecipesByIngredient(db.listRecipes(), ingredient);
    res.status(200).json(ok(result));
  }));
}

// ---------------------------------------------------------------------------
// Error-handling middleware
// ---------------------------------------------------------------------------

/**
 * 404 for unmatched routes.
 */
function notFoundHandler(req, res) {
  res.status(404).json(fail('Route not found.'));
}

/**
 * Centralized error handler. Maps thrown errors to the JSON envelope and the
 * appropriate status. Validation errors thrown by db.js/logic.js surface as
 * 400 (bad input); explicit HttpErrors keep their status; everything else is an
 * unexpected 500. Never leaks a stack trace to the client.
 *
 * @param {Error} err
 * @param {object} req
 * @param {object} res
 * @param {function} next
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Malformed JSON body from express.json() -> 400.
  if (err && err.type === 'entity.parse.failed') {
    res.status(400).json(fail('Invalid JSON in request body.'));
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.status).json(fail(err.message));
    return;
  }

  // Validation errors thrown by db.js / logic.js are client errors (400).
  if (err instanceof Error && isValidationError(err.message)) {
    res.status(400).json(fail(err.message));
    return;
  }

  // Unexpected failure: log full context server-side, return a generic 500.
  // eslint-disable-next-line no-console
  console.error('Unexpected error handling request:', err);
  res.status(500).json(fail('Internal server error.'));
}

/**
 * Heuristic: messages from the data/logic layers are deterministic, user-facing
 * validation messages (per DATA.md / LOGIC.md contracts). Treat those as 400s.
 * @param {string} message
 * @returns {boolean}
 */
function isValidationError(message) {
  if (typeof message !== 'string') {
    return false;
  }
  return (
    message.includes('must be') ||
    message.includes('must have') ||
    message.includes('received:') ||
    message.includes('does not exist')
  );
}

// ---------------------------------------------------------------------------
// Entry point (only when run directly)
// ---------------------------------------------------------------------------

if (require.main === module) {
  const db = createDb();
  const app = createApp(db);
  const port = process.env.PORT || DEFAULT_PORT;

  const server = app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`Recipe Box API listening on port ${port}`);
  });

  const shutdown = () => {
    server.close(() => {
      try {
        db.close();
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Error closing database:', error);
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };
