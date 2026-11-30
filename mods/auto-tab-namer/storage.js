import { normalizeProviderMode } from "./providers.js";

export const STORAGE_ENABLED_KEY = "auto_tab_namer.enabled";
export const STORAGE_PROVIDER_KEY = "auto_tab_namer.provider";
export const STORAGE_TABS_KEY = "auto_tab_namer.tabs";

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function pruneRecords(records, liveTabIds) {
  let changed = false;
  for (const id of Object.keys(records)) {
    if (!liveTabIds.has(id)) {
      delete records[id];
      changed = true;
    }
  }
  return changed;
}

export function createStore({ storage = globalThis.localStorage, defaultProvider = "auto", logger = null } = {}) {
  const safeGet = (key) => {
    try {
      return storage?.getItem?.(key) ?? null;
    } catch (err) {
      logger?.warn?.(`[auto-tab-namer] storage read failed (${key}): ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };

  const safeSet = (key, value) => {
    try {
      storage?.setItem?.(key, value);
      return true;
    } catch (err) {
      logger?.warn?.(`[auto-tab-namer] storage write failed (${key}): ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  return {
    getEnabled() {
      return safeGet(STORAGE_ENABLED_KEY) !== "false";
    },
    setEnabled(enabled) {
      return safeSet(STORAGE_ENABLED_KEY, String(Boolean(enabled)));
    },
    getProvider() {
      return normalizeProviderMode(safeGet(STORAGE_PROVIDER_KEY) ?? defaultProvider);
    },
    setProvider(mode) {
      return safeSet(STORAGE_PROVIDER_KEY, normalizeProviderMode(mode));
    },
    loadRecords() {
      const raw = safeGet(STORAGE_TABS_KEY);
      if (!raw) return {};
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) return {};
        const valid = {};
        for (const [id, entry] of Object.entries(parsed)) {
          if (isPlainObject(entry)) valid[id] = entry;
        }
        return valid;
      } catch (err) {
        logger?.warn?.(`[auto-tab-namer] corrupt tab records reset: ${err instanceof Error ? err.message : String(err)}`);
        return {};
      }
    },
    saveRecords(records) {
      return safeSet(STORAGE_TABS_KEY, JSON.stringify(records));
    },
  };
}
