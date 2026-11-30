import test from "node:test";
import assert from "node:assert/strict";
import { createStore, pruneRecords, STORAGE_TABS_KEY } from "../mods/auto-tab-namer/storage.js";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

test("createStore reads, persists, and normalizes settings safely", () => {
  const store = createStore({ storage: memoryStorage(), defaultProvider: "claude" });
  assert.equal(store.getEnabled(), true);
  assert.equal(store.getProvider(), "claude");

  store.setEnabled(false);
  store.setProvider("invalid-mode");
  assert.equal(store.getEnabled(), false);
  assert.equal(store.getProvider(), "auto");
});

test("loadRecords recovers from corrupt JSON and strips invalid entries", () => {
  const warnings = [];
  const logger = { warn: (msg) => warnings.push(msg) };

  const corruptStore = createStore({
    storage: memoryStorage({ [STORAGE_TABS_KEY]: "{bad json" }),
    logger,
  });
  assert.deepEqual(corruptStore.loadRecords(), {});
  assert.equal(warnings.length, 1);

  const mixedStore = createStore({
    storage: memoryStorage({
      [STORAGE_TABS_KEY]: JSON.stringify({
        t1: { name: "Fix tests", at: 100 },
        t2: "corrupt-entry",
        t3: [1, 2, 3],
        t4: null,
      }),
    }),
  });
  assert.deepEqual(mixedStore.loadRecords(), { t1: { name: "Fix tests", at: 100 } });
});

test("createStore handles throwing storage backends without crashing", () => {
  const warnings = [];
  const brokenStorage = {
    getItem() {
      throw new Error("Storage blocked");
    },
    setItem() {
      throw new Error("Quota exceeded");
    },
  };
  const store = createStore({ storage: brokenStorage, defaultProvider: "codex", logger: { warn: (m) => warnings.push(m) } });

  assert.equal(store.getEnabled(), true);
  assert.equal(store.getProvider(), "codex");
  assert.equal(store.setEnabled(false), false);
  assert.equal(store.saveRecords({}), false);
  assert.equal(warnings.length, 4);
});

test("pruneRecords deletes closed tab IDs and reports whether records changed", () => {
  const records = { t1: { name: "Keep" }, t2: { name: "Drop" } };
  assert.equal(pruneRecords(records, new Set(["t1"])), true);
  assert.deepEqual(records, { t1: { name: "Keep" } });
  assert.equal(pruneRecords(records, new Set(["t1"])), false);
});
