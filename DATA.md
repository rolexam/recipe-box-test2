# Data Layer Contract (`db.js`)

The data layer exports a single **factory** function and nothing else. It owns
all SQLite access for the Recipe Box app. The API layer (Subagent 2) should
depend only on the repository object returned by `createDb` and on the shapes
documented here.

```js
const { createDb } = require('./db');
```

## Module export

```js
module.exports = { createDb };
```

## `createDb(filename?) -> repository`

Creates (if needed) the schema, enables foreign keys, and returns a repository
object bound to one SQLite connection.

| Param      | Type   | Default        | Notes                                            |
| ---------- | ------ | -------------- | ------------------------------------------------ |
| `filename` | string | `'recipes.db'` | Pass `':memory:'` for an in-memory db (testing). |

Returns: a **repository object** with the methods below. Each connection
pre-compiles its parameterized statements; create one repository per process
(or per test) and reuse it.

### Schema

```sql
recipes(
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT    NOT NULL,
  servings     INTEGER NOT NULL,
  instructions TEXT
)

ingredients(
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  name      TEXT    NOT NULL,
  quantity  REAL,
  unit      TEXT
)
```

`PRAGMA foreign_keys = ON` is set on every connection, so deleting a recipe
cascades to its ingredients. An index on `ingredients.recipe_id` is created.

## Canonical recipe shape

Every method that returns a recipe returns exactly this shape. `instructions`,
`quantity`, and `unit` are `null` when absent (never `undefined`).

```js
{
  id: number,
  title: string,
  servings: number,            // positive integer
  instructions: string | null,
  ingredients: [
    {
      id: number,
      recipe_id: number,
      name: string,
      quantity: number | null,
      unit: string | null
    }
  ]
}
```

## Repository methods

### `createRecipe(input) -> recipe`

Inserts a recipe and its ingredients inside a single transaction.

**Param `input`:**

```js
{
  title: string,              // required, non-empty (trimmed)
  servings: number,           // required, positive integer
  instructions?: string|null, // optional -> stored as null if omitted
  ingredients: [              // required array (may be empty)
    {
      name: string,           // required, non-empty (trimmed)
      quantity?: number|null, // optional -> null
      unit?: string|null      // optional -> null
    }
  ]
}
```

**Returns:** the created recipe in the canonical shape, with `id` assigned and
each ingredient carrying its `id` and `recipe_id`.

**Does not mutate `input`.**

**Throws `Error` when:**

- input is not a plain object — `"Recipe input must be an object."`
- `title` is not a non-empty string — `"Recipe title must be a non-empty string."`
- `servings` is not a positive integer — `"Recipe servings must be a positive integer."`
- `ingredients` is not an array — `"Recipe ingredients must be an array."`
- an ingredient is not an object — `"Ingredient at index N must be an object."`
- an ingredient `name` is empty — `"Ingredient at index N must have a non-empty name."`
- an ingredient `quantity` is provided but not a number — `"Ingredient at index N quantity must be a number when provided."`
- an ingredient `unit` is provided but not a string — `"Ingredient at index N unit must be a string when provided."`

---

### `getRecipe(id) -> recipe | null`

**Param `id`:** positive integer (numeric strings like `"3"` are accepted and
coerced).

**Returns:** the recipe in canonical shape, or `null` if no recipe has that id.

**Throws `Error`:** `"Recipe id must be a positive integer."` if `id` is not a
positive integer (or numeric string that resolves to one).

---

### `listRecipes() -> recipe[]`

**Returns:** an array of all recipes (ordered by `id` ascending), each with its
`ingredients` array. Returns `[]` when there are no recipes. Never `null`.

---

### `updateRecipe(id, input) -> recipe | null`

Replaces the recipe's fields **and its entire ingredient set** inside a single
transaction (old ingredients are deleted, new ones inserted).

**Param `id`:** positive integer (numeric strings accepted).
**Param `input`:** same shape and validation rules as `createRecipe`.

**Returns:** the updated recipe in canonical shape, or `null` if no recipe with
that `id` exists (no rows are changed in that case).

**Does not mutate `input`.**

**Throws `Error`:** same id error as `getRecipe`, plus the same validation
errors as `createRecipe`. Validation runs before any write.

> Note: this is a full replace, not a patch. Callers must send the complete
> desired field set and ingredient list.

---

### `deleteRecipe(id) -> boolean`

**Param `id`:** positive integer (numeric strings accepted).

**Returns:** `true` if a recipe row was deleted, `false` if no row matched.
Ingredients are removed automatically via `ON DELETE CASCADE`.

**Throws `Error`:** `"Recipe id must be a positive integer."` for invalid ids.

---

### `close() -> void`

Closes the underlying SQLite connection. Call once when shutting down (or after
a test). The repository must not be used afterward.

## Guarantees

- **Parameterized SQL only** — no string concatenation; safe against injection.
- **Immutability** — input arguments are never mutated; fresh objects returned.
- **Transactions** — `createRecipe` and `updateRecipe` are atomic.
- **Validation at the boundary** — invalid input throws before touching the db.
