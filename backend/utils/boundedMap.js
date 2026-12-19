'use strict';
// Keeps an in-memory Map or Set from growing without limit. When it goes past `max`, the OLDEST entries
// (first-inserted) are dropped until it is back to `keep`. Clearing everything, as before, let an attacker
// reset every rate-limit counter at once just by spreading requests over many addresses.
function trimOldest(collection, max, keep = Math.floor(max * 0.8)) {
  if (collection.size <= max) return 0;
  let removed = 0;
  for (const key of collection.keys()) {
    if (collection.size <= keep) break;
    collection.delete(key);
    removed++;
  }
  return removed;
}
module.exports = { trimOldest };
