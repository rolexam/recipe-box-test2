// Recipe Search frontend — vanilla JS, no build step.
// API contract (to be confirmed by Backend):
//   GET /search?ingredient=<encoded term>
//   200 -> { success: true,  data: [{ id, title }], error: null }
//   err -> { success: false, data: null,            error: "<message>" }
(function () {
  "use strict";

  var SEARCH_ENDPOINT = "/search";
  var QUERY_PARAM = "ingredient";
  var DEBOUNCE_MS = 300;

  var form = document.getElementById("search-form");
  var input = document.getElementById("ingredient-input");
  var statusEl = document.getElementById("status");
  var resultsEl = document.getElementById("results");

  var debounceTimer = null;
  // Track the latest request so out-of-order responses don't clobber newer ones.
  var requestSeq = 0;

  function setStatus(message, isError) {
    statusEl.textContent = message || "";
    statusEl.classList.toggle("error", Boolean(isError));
  }

  function clearResults() {
    resultsEl.textContent = "";
  }

  function renderResults(items) {
    clearResults();
    var fragment = document.createDocumentFragment();
    items.forEach(function (item) {
      var li = document.createElement("li");
      li.textContent = item && item.title != null ? String(item.title) : "(untitled)";
      if (item && item.id != null) {
        li.dataset.id = String(item.id);
      }
      fragment.appendChild(li);
    });
    resultsEl.appendChild(fragment);
  }

  function search(term) {
    var trimmed = (term || "").trim();

    // Skip blank terms entirely.
    if (!trimmed) {
      clearResults();
      setStatus("");
      return;
    }

    var seq = ++requestSeq;
    setStatus("Searching…");

    var url = SEARCH_ENDPOINT + "?" + QUERY_PARAM + "=" + encodeURIComponent(trimmed);

    fetch(url, { headers: { Accept: "application/json" } })
      .then(function (response) {
        return response
          .json()
          .catch(function () {
            // Non-JSON body (e.g. an HTML error page).
            return null;
          })
          .then(function (body) {
            return { ok: response.ok, status: response.status, body: body };
          });
      })
      .then(function (result) {
        // Ignore stale responses.
        if (seq !== requestSeq) {
          return;
        }

        var body = result.body;

        // HTTP-level error or unparseable body.
        if (!result.ok || !body) {
          var serverMsg = body && body.error ? body.error : null;
          setStatus(serverMsg || "Search failed (" + result.status + "). Please try again.", true);
          clearResults();
          return;
        }

        // Envelope-level error.
        if (body.success === false) {
          setStatus(body.error || "Search failed. Please try again.", true);
          clearResults();
          return;
        }

        var items = Array.isArray(body.data) ? body.data : [];

        if (items.length === 0) {
          clearResults();
          setStatus("No recipes found");
          return;
        }

        setStatus(
          items.length + " recipe" + (items.length === 1 ? "" : "s") + " found"
        );
        renderResults(items);
      })
      .catch(function () {
        if (seq !== requestSeq) {
          return;
        }
        // Network / fetch failure.
        setStatus("Network error. Please check your connection and try again.", true);
        clearResults();
      });
  }

  // Debounced live search while typing.
  input.addEventListener("input", function () {
    var value = input.value;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(function () {
      search(value);
    }, DEBOUNCE_MS);
  });

  // Immediate search on submit (Enter / button).
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    search(input.value);
  });
})();
