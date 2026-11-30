import test from "node:test";
import assert from "node:assert/strict";
import {
  FAILURE_RETRY_COOLDOWN_MS,
  NAMED_TAB_COOLDOWN_MS,
  scanTabs,
  UNNAMED_TAB_COOLDOWN_MS,
} from "../mods/auto-tab-namer/scanner.js";

function makePane(tab, terminal, overrides = {}) {
  return {
    tab,
    terminal,
    title: "Claude Code",
    cwd: "/Users/dev/workspace/payments",
    branch: "main",
    focused: true,
    program: { key: "claude", name: "Claude Code", agent: true, shell: false },
    ...overrides,
  };
}

test("scanTabs renames unnamed tab, records snapshot, and prunes closed tabs", async () => {
  const renames = [];
  const records = { "closed-tab": { name: "Old tab", at: 100 } };
  const tabs = [{ id: "tab-1", name: "1", named: false, settled: false, status: "working", changed_at: 10 }];

  const result = await scanTabs({
    spacesFn: () => [{ id: "s1", tabs }],
    panesFn: () => [makePane("tab-1", "t1")],
    renameTabFn: (id, name) => renames.push({ id, name }),
    hcFn: async () => ({ code: 0, stdout: "Fixing Stripe webhook signature check\n", stderr: "" }),
    execFn: async () => ({ code: 0, stdout: "Fix Stripe webhooks\n", stderr: "" }),
    records,
    mode: "claude",
    nowFn: () => 5000,
  });

  assert.deepEqual(renames, [{ id: "tab-1", name: "Fix Stripe webhooks" }]);
  assert.equal(result.renamedCount, 1);
  assert.equal(result.failedCount, 0);
  assert.equal(result.lastProvider, "claude");
  assert.equal(result.recordsDirty, true);
  assert.equal(records["tab-1"].name, "Fix Stripe webhooks");
  assert.equal("closed-tab" in records, false);
});

test("scanTabs aborts rename if user manually renames tab while provider is running", async () => {
  const renames = [];
  const records = {};
  let liveTab = { id: "tab-1", name: "1", named: false, settled: false, status: "working", changed_at: 10 };

  const result = await scanTabs({
    spacesFn: () => [{ id: "s1", tabs: [liveTab] }],
    panesFn: () => [makePane("tab-1", "t1")],
    renameTabFn: (id, name) => renames.push({ id, name }),
    hcFn: async () => ({ code: 0, stdout: "Working on checkout flow\n", stderr: "" }),
    execFn: async () => {
      // User manually renames the tab while the LLM call is in flight.
      liveTab = { ...liveTab, name: "My Custom Name", named: true };
      return { code: 0, stdout: "Fix checkout flow\n", stderr: "" };
    },
    records,
    mode: "claude",
    nowFn: () => 5000,
  });

  assert.deepEqual(renames, []);
  assert.equal(result.renamedCount, 0);
  assert.equal(records["tab-1"], undefined);
});

test("scanTabs aborts rename and drops record if tab closes while provider is running", async () => {
  const renames = [];
  const records = { "tab-1": { name: "Old Name", at: 100 } };
  let tabs = [{ id: "tab-1", name: "Old Name", named: true, settled: false, status: "working", changed_at: 10 }];

  const result = await scanTabs({
    spacesFn: () => [{ id: "s1", tabs }],
    panesFn: () => [makePane("tab-1", "t1")],
    renameTabFn: (id, name) => renames.push({ id, name }),
    hcFn: async () => ({ code: 0, stdout: "Debugging Redis failover\n", stderr: "" }),
    execFn: async () => {
      tabs = [];
      return { code: 0, stdout: "Debug Redis failover\n", stderr: "" };
    },
    records,
    mode: "claude",
    force: true,
    onlyTabId: "tab-1",
    nowFn: () => 5000,
  });

  assert.deepEqual(renames, []);
  assert.equal(result.renamedCount, 0);
  assert.equal(records["tab-1"], undefined);
});

test("manual Rename returning NONE does not hijack ownership of a manually named tab", async () => {
  const renames = [];
  const records = {};
  const tab = { id: "tab-1", name: "Deploy Prod", named: true, settled: false, status: "idle", changed_at: 10 };

  await scanTabs({
    spacesFn: () => [{ id: "s1", tabs: [tab] }],
    panesFn: () => [makePane("tab-1", "t1")],
    renameTabFn: (id, name) => renames.push({ id, name }),
    hcFn: async () => ({ code: 0, stdout: "idle prompt\n", stderr: "" }),
    execFn: async () => ({ code: 0, stdout: "NONE\n", stderr: "" }),
    records,
    mode: "claude",
    force: true,
    onlyTabId: "tab-1",
    manual: true,
    nowFn: () => 1000,
  });

  assert.deepEqual(renames, []);
  assert.equal(records["tab-1"].name, null);

  // Subsequent background scan must still respect manual ownership and skip this tab.
  let execCalled = false;
  await scanTabs({
    spacesFn: () => [{ id: "s1", tabs: [tab] }],
    panesFn: () => [makePane("tab-1", "t1")],
    renameTabFn: (id, name) => renames.push({ id, name }),
    hcFn: async () => ({ code: 0, stdout: "Totally different output\n", stderr: "" }),
    execFn: async () => {
      execCalled = true;
      return { code: 0, stdout: "Hijacked Title\n", stderr: "" };
    },
    records,
    mode: "claude",
    nowFn: () => 1000 + NAMED_TAB_COOLDOWN_MS + 1000,
  });

  assert.equal(execCalled, false);
  assert.deepEqual(renames, []);
});

test("scanTabs enforces unnamed, named, and failure retry cooldowns", async () => {
  const records = {};
  let now = 10_000;
  let execCalls = 0;
  const tab = { id: "tab-1", name: "1", named: false, settled: false, status: "working", changed_at: 10 };

  const runScan = (execFn) =>
    scanTabs({
      spacesFn: () => [{ id: "s1", tabs: [tab] }],
      panesFn: () => [makePane("tab-1", "t1")],
      renameTabFn: (_id, name) => {
        tab.name = name;
        tab.named = true;
      },
      hcFn: async () => ({ code: 0, stdout: `Active work ${now}\n`, stderr: "" }),
      execFn: async (...args) => {
        execCalls++;
        return execFn(...args);
      },
      records,
      mode: "claude",
      nowFn: () => now,
    });

  // First scan fails provider -> sets failure cooldown (60s).
  const res1 = await runScan(async () => ({ code: 1, stdout: "", stderr: "offline" }));
  assert.equal(res1.failedCount, 1);
  assert.equal(execCalls, 1);

  // Within failure cooldown (50s later) -> skipped even though > unnamed cooldown (45s).
  now += UNNAMED_TAB_COOLDOWN_MS + 5_000;
  await runScan(async () => ({ code: 0, stdout: "Fix billing tests\n", stderr: "" }));
  assert.equal(execCalls, 1);

  // Past failure cooldown (65s after failure) -> retries and succeeds.
  now = 10_000 + FAILURE_RETRY_COOLDOWN_MS + 1_000;
  const res2 = await runScan(async () => ({ code: 0, stdout: "Fix billing tests\n", stderr: "" }));
  assert.equal(res2.renamedCount, 1);
  assert.equal(execCalls, 2);

  // Within named cooldown (300s) -> skipped.
  now += NAMED_TAB_COOLDOWN_MS - 1_000;
  await runScan(async () => ({ code: 0, stdout: "Something else\n", stderr: "" }));
  assert.equal(execCalls, 2);
});
