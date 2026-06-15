# LOGIC.md — Business Logic Module (`logic.js`)

Pure, dependency-free business logic for the Recipe Box app.

- **Module system:** CommonJS (`require` / `module.exports`), Node 22.
- **Purity:** This module performs NO I/O and imports NO database. All data
  access happens through an injected accessor function (see
  `buildShoppingList`).
- **Immutability:** Inputs are never mutated. Every function returns new
  objects/arrays.

```js
const { scaleServings, buildShoppingList } = require('./logic.js');
```

Exports exactly: `{ scaleServings, buildShoppingList }`.

---

## Shared data shapes

### Recipe
```js
{
  id: number,
  title: string,
  servings: number,          // must be a positive number for scaling
  instructions: string,
  ingredients: Ingredient[]
}
```

### Ingredient
```js
{
  id: number,
  recipe_id: number,
  name: string,
  quantity: number | null,   // null / non-numeric tolerated (see rules below)
  unit: string
}
```

---

## `scaleServings(recipe, targetServings)`

Scale every ingredient quantity to a new serving count.

### Signature
```js
scaleServings(recipe: Recipe, targetServings: number): Recipe
```

### Parameters
- `recipe` — a Recipe object (see shape above). Must be a non-null object.
- `targetServings` — the desired number of servings. Must be a positive,
  finite number.

### Behavior
- Computes `factor = targetServings / recipe.servings`.
- Returns a **new** Recipe object:
  - `servings` is set to `targetServings`.
  - Each ingredient is shallow-copied; its `quantity` is multiplied by `factor`
    and rounded to **3 decimal places**.
  - Ingredients whose `quantity` is `null` or non-numeric are copied through
    **unchanged** (quantity left as-is).
- If `recipe.ingredients` is missing or not an array, it is treated as an empty
  array (returns `ingredients: []`).
- Input `recipe` and its ingredients are **not mutated**.

### Returns
A new Recipe object (same shape as input) with updated `servings` and scaled
`ingredients`.

### Throws (`Error`)
- `recipe must be an object, received: <value>` — if `recipe` is null or not an
  object.
- `targetServings must be a positive number, received: <value>` — if
  `targetServings` is not a positive finite number.
- `recipe.servings must be a positive number, received: <value>` — if
  `recipe.servings` is not a positive finite number.

### Example
```js
scaleServings(
  { id: 1, title: 'Pancakes', servings: 4, instructions: '...',
    ingredients: [{ id: 1, recipe_id: 1, name: 'Flour', quantity: 200, unit: 'g' }] },
  6
);
// => servings: 6, Flour quantity: 300
```

---

## `buildShoppingList(recipeIds, getRecipeById)`

Aggregate ingredients across multiple recipes into a combined shopping list.

### Signature
```js
buildShoppingList(
  recipeIds: Array<number|string>,
  getRecipeById: (id: number|string) => Recipe | null
): Array<{ name: string, unit: any, quantity: number }>
```

### Parameters
- `recipeIds` — an array of recipe ids. Must be an array (may be empty).
- `getRecipeById` — **INJECTED** data accessor. Contract:
  - Called once per id in `recipeIds`.
  - Receives a single id, returns a **Recipe** object (same shape as
    `scaleServings`), or `null`/`undefined` for unknown ids.
  - The API layer is expected to pass `db.getRecipe` (or an equivalent
    wrapper). **This module never imports the database.**
  - Must be a function.

### Behavior
- Fetches each recipe via `getRecipeById`. Ids resolving to `null`/`undefined`
  are **skipped**.
- Aggregates ingredients across all fetched recipes by a key of
  **(name, unit)**. Matching is **case-insensitive and trim-insensitive**
  (e.g. `"Flour"` + `" flour "` with units `"g"` / `"G"` merge into one line).
  The first-seen `name`/`unit` casing is preserved in the output.
- Sums quantities. `null`/non-numeric quantities count as **0** toward the sum,
  but the line item is still **included**.
- Final quantities are rounded to **3 decimal places**.
- Returns a **new** array, sorted by `name` (via `localeCompare`) for
  deterministic output.
- No fetched recipe or ingredient is mutated.

### Returns
A new array of line items:
```js
[{ name: string, unit: any, quantity: number }, ...]
```

### Throws (`Error`)
- `recipeIds must be an array, received: <value>` — if `recipeIds` is not an
  array.
- `getRecipeById must be a function, received: <type>` — if `getRecipeById` is
  not a function.

### Example
```js
const getRecipeById = (id) => db.getRecipe(id); // injected by API layer
buildShoppingList([1, 2, 999], getRecipeById);
// id 999 -> null is skipped; matching (name, unit) lines are summed and sorted.
```

---

## Key decisions

- **Rounding:** quantities rounded to 3 decimals using an `EPSILON`-aware
  rounder to avoid floating-point artifacts.
- **Aggregation key:** `(name, unit)`, normalized via `trim().toLowerCase()`
  so equivalent ingredients merge regardless of casing/whitespace.
- **Non-numeric quantities:** preserved as-is in `scaleServings`; treated as `0`
  for summing in `buildShoppingList` (line still included).
- **Dependency injection:** all DB access is via the injected `getRecipeById`
  callback — the module stays pure and independently testable.
- **Determinism:** shopping list is always sorted by name.
