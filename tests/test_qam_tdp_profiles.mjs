import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../src/util/patch.ts", import.meta.url), "utf8");
const code = stripTypeScriptTypes(
  source.slice(source.indexOf("\nclass TDPPatch"), source.indexOf("\nclass GPUPerformancePatch"))
) + "\nTDPPatch;";

const varint = (value) => {
  let n = BigInt(value);
  const result = [];
  while (n >= 128n) {
    result.push(Number(n & 127n) | 128);
    n >>= 7n;
  }
  result.push(Number(n));
  return result;
};
const encode = (...bytes) => Buffer.from(bytes.flat()).toString("base64");
const modern = (field, value) => encode(varint(field * 8), varint(value));
function harness({ native = true, perf = true } = {}) {
  let app = "100";
  let notify;
  let active = true;
  let perGame = true;
  const timers = new Map();
  let timerId = 0;
  let hardwareEnabled = true;
  const writes = [];
  const applied = [];
  const profiles = new Map([["100", [13, true]], ["200", [12, true]], ["769", [10, false]]]);
  const current = () => profiles.get(perGame ? app : "769");
  const store = {
    m_msgState: { current_game_id: "100", active_profile_game_id: "100" },
    msgSettingsPerApp: perf ? { tdp_limit: 13, is_tdp_limit_enabled: true } : {},
  };
  class Store {
    static Get() { return store; }
    SetGameSpecificProfileEnabled(_enabled) {}
  }

  let patch;
  const resync = (tag) => {
    const [tdp, enabled] = current();
    // Same public entry point used in Backend.handleTDP, with device I/O stubbed.
    patch.syncTDP(enabled ? tdp : undefined, enabled);
    if (hardwareEnabled && !enabled) applied.push(["unlock"]);
    hardwareEnabled = enabled;
    applied.push([tag, tdp, enabled]);
  };
  const SteamClient = {
    ...(native ? { Settings: { SetSetting: () => "native result" } } : {}),
    System: {
      Perf: {
        RegisterForStateChanges: (cb) => { notify = cb; return { unregister() {} }; },
      },
      RegisterForBatteryStateChanges: () => ({ unregister() {} }),
    },
  };
  const Patch = vm.runInNewContext(code, {
    RunningApps: { active: () => app },
    Settings: {
      ensureEnable: () => active, appGPUMode: () => 0,
      appOverWrite: () => perGame, ensureApp: () => current(),
      appTDP: () => current()[0], appTDPEnable: () => current()[1],
      saveOverWrite: (enabled) => { perGame = enabled; },
      saveTDPFromQAM: (tdp, enabled) => {
        profiles.set(perGame ? app : "769", [tdp, enabled]);
        writes.push([app, tdp, enabled]);
      },
    },
    Backend: { applySettings: () => resync("profile") },
    APPLYTYPE: { SET_TDP: "SET_TDP" },
    GPUMODE: { AUTO: 99 },
    SteamUtils: { RegisterForOnResumeFromSuspend: () => ({ unregister() {} }) },
    SteamClient,
    atob,
    afterPatch: (obj, key, hook) => {
      const original = obj[key];
      obj[key] = function (...args) { return hook(args, original.apply(this, args)); };
      return { unpatch: () => { obj[key] = original; } };
    },
    setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id) => { timers.delete(id); },
    console,
  });
  patch = new Patch();
  patch.init(Store);
  patch.patch((ok) => assert.ok(ok));
  return {
    patch, profiles, writes, applied, store, resync,
    change({ appId, gameId, profileId, tdp, enabled } = {}) {
      if (appId !== undefined) app = appId;
      if (gameId !== undefined) store.m_msgState.current_game_id = gameId;
      if (profileId !== undefined) store.m_msgState.active_profile_game_id = profileId;
      if (tdp !== undefined) store.msgSettingsPerApp.tdp_limit = tdp;
      if (enabled !== undefined) store.msgSettingsPerApp.is_tdp_limit_enabled = enabled;
      notify();
    },
    flush() {
      while (timers.size) {
        const [id, fn] = timers.entries().next().value;
        timers.delete(id);
        fn();
      }
    },
    native(payload) { return SteamClient.Settings.SetSetting(payload); },
    disable() { active = false; },
    toggle(enabled) { new Store().SetGameSpecificProfileEnabled(enabled); },
  };
}

test("game selection restores the saved TDP without saving Steam's default", () => {
  const h = harness();
  h.change({ appId: "200", gameId: "200", profileId: "200", tdp: 15 });
  h.flush();
  assert.deepEqual(h.profiles.get("200"), [12, true]);
  assert.equal(h.store.msgSettingsPerApp.tdp_limit, 12);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.applied, [["profile", 12, true]]);
});

test("independent Steam and app switches cannot overwrite either profile", () => {
  const h = harness();
  h.change({ gameId: "200", tdp: 15 });
  h.flush();
  h.change({ appId: "200", profileId: "200", tdp: 15 });
  h.flush();
  h.change({ gameId: "100", appId: "100", profileId: "100", tdp: 15 });
  h.flush();
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.profiles.get("100"), [13, true]);
  assert.deepEqual(h.profiles.get("200"), [12, true]);
});

test("a delayed Steam snapshot still cannot overwrite the saved profile", () => {
  const h = harness();
  h.change({ appId: "200", gameId: "200", profileId: "200" });
  h.flush();
  h.change({ tdp: 15 }); // Arrives after the game IDs and first debounce.
  h.flush();
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.profiles.get("200"), [12, true]);
  assert.equal(h.store.msgSettingsPerApp.tdp_limit, 12);
});

test("modern slider edit survives the same debounce window as an app transition", () => {
  const h = harness();
  h.change({ appId: "200", gameId: "200", profileId: "200", tdp: 15 });
  assert.equal(h.native(modern(22002, 14)), "native result");
  h.change({ tdp: 15 });
  h.flush();
  assert.deepEqual(h.writes, [["200", 14, true]]);
  assert.equal(h.store.msgSettingsPerApp.tdp_limit, 14);
});

test("a native per-game toggle uses the new target without overwriting it", () => {
  const h = harness();
  h.toggle(false);
  h.change({ profileId: "769", tdp: 15 });
  h.flush();
  assert.deepEqual(h.profiles.get("769"), [10, false]);
  assert.equal(h.store.msgSettingsPerApp.is_tdp_limit_enabled, false);
  assert.deepEqual(h.writes, []);
});

test("modern disable with missing or zero perf limit unlocks once", () => {
  for (const tdp of [undefined, 0]) {
    const h = harness();
    h.store.msgSettingsPerApp.tdp_limit = tdp;
    h.native(modern(22001, 0));
    h.native(modern(22001, 0));
    h.change({ enabled: false });
    h.flush();
    assert.deepEqual(h.applied, [["unlock"], ["profile", 13, false]]);
    assert.deepEqual(h.writes, [["100", 13, false]]);
  }
});

test("unrelated, malformed, mixed, and out-of-range messages do not write", () => {
  const h = harness();
  for (const payload of [
    modern(22003, 15), modern(22001, 2), modern(22002, 0),
    modern(22002, 2147483648), encode(varint(22002 * 8), [0x8e, 0]),
    encode(varint(22002 * 8), 14, varint(22001 * 8), 0), "not base64!",
  ]) h.native(payload);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.applied, []);
});

test("no native API or performance TDP fields does not cause a startup write", () => {
  const h = harness({ native: false, perf: false });
  h.change({ appId: "200", gameId: "200", profileId: "200" });
  h.flush();
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.applied, []);
});

test("missing native methods leave same-profile slider changes alone", () => {
  const h = harness({ native: false });
  h.change({ tdp: 14 });
  h.flush();
  assert.equal(h.store.msgSettingsPerApp.tdp_limit, 14);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.applied, []);
});

test("modern per-game edits ignore a game-app identity mismatch", () => {
  const h = harness();
  h.change({ gameId: "200", profileId: "200" });
  h.native(modern(22002, 14));
  assert.deepEqual(h.writes, []);
});

test("disabled plugin and queued callbacks after unload cannot write", () => {
  const h = harness();
  h.disable();
  h.native(modern(22002, 14));
  h.change({ tdp: 14 });
  h.patch.unpatch();
  h.native(modern(22002, 15));
  h.flush();
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.applied, []);
});

const backendSource = readFileSync(new URL("../src/util/backend.ts", import.meta.url), "utf8");
const backendCode = stripTypeScriptTypes(
  backendSource.slice(backendSource.indexOf("export class Backend {")).replace("export class Backend", "class Backend")
) + "\nBackend;";

function backendTdpHarness({ enabled = false, native = false, unlockResults = [] } = {}) {
  const writes = [];
  const sync = [];
  const APPLYTYPE = new Proxy({}, { get: (_target, name) => name });
  const Backend = vm.runInNewContext(backendCode, {
    APPLYTYPE,
    GPUMODE: { NOLIMIT: 0 },
    DEFAULT_TDP_MIN: 3,
    DEFAULT_TDP_MAX: 30,
    Settings: {
      ensureEnable: () => true,
      appGPUMode: () => 0,
      appTDPEnable: () => enabled,
      appEnableNativeTDPSlider: () => native,
      appEnableCustomTDPRange: () => false,
      appCustomTDPRangeMax: () => 30,
      appCustomTDPRangeMin: () => 3,
      appTDP: () => 15,
    },
    Logger: { info() {}, warn() {} },
    QAMPatch: { syncTDP: (...args) => sync.push(args) },
    setCpuTDP: async (value) => writes.push(["set", value]),
    setCpuTDPUnlimited: async () => {
      writes.push(["clear"]);
      return unlockResults.shift();
    },
    console: { error(error) { assert.fail(error); } },
  });
  Backend.data = { getTdpMin: () => 3, getTdpMax: () => 30 };
  return {
    writes, sync,
    settings: (nextEnabled, nextNative = native) => {
      enabled = nextEnabled;
      native = nextNative;
    },
    apply: () => Backend.applySettings(APPLYTYPE.SET_TDP),
  };
}

test("failed TDP clear stays pending and successful clear is not repeated", async () => {
  const tdp = backendTdpHarness({ unlockResults: [false, true] });
  tdp.settings(true);
  await tdp.apply();
  tdp.settings(false);
  await tdp.apply();
  await tdp.apply();
  await tdp.apply();
  assert.deepEqual(tdp.writes, [["set", 15], ["clear"], ["clear"]]);
  assert.deepEqual(tdp.sync, [[15, true], [undefined, false], [undefined, false], [undefined, false]]);
});

test("starting with a disabled TDP limit does not write hardware max", async () => {
  const tdp = backendTdpHarness();
  await tdp.apply();
  await tdp.apply();
  assert.deepEqual(tdp.writes, []);
});

test("native Steam slider remains responsible for TDP even with a clear pending", async () => {
  const tdp = backendTdpHarness({ enabled: true, unlockResults: [false, true] });
  tdp.settings(false);
  await tdp.apply();
  tdp.settings(false, true);
  await tdp.apply();
  assert.deepEqual(tdp.writes, [["clear"]]);
  assert.deepEqual(tdp.sync, [[undefined, false]]);
});

test("simultaneous disabled applies share the successful TDP clear", async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const tdp = backendTdpHarness({ enabled: true, unlockResults: [pending] });
  tdp.settings(false);
  const first = tdp.apply();
  const second = tdp.apply();
  await new Promise(setImmediate);
  const writesWhilePending = [...tdp.writes];
  finish(true);
  await Promise.all([first, second]);
  assert.deepEqual(writesWhilePending, [["clear"]]);
  assert.deepEqual(tdp.writes, [["clear"]]);
});

test("re-enabling TDP waits for a pending hardware clear", async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const tdp = backendTdpHarness({ enabled: true, unlockResults: [pending] });
  tdp.settings(false);
  const clear = tdp.apply();
  await new Promise(setImmediate);
  tdp.settings(true);
  const enable = tdp.apply();
  await new Promise(setImmediate);
  const writesWhilePending = [...tdp.writes];
  finish(true);
  await Promise.all([clear, enable]);
  assert.deepEqual(writesWhilePending, [["clear"]]);
  assert.deepEqual(tdp.writes, [["clear"], ["set", 15]]);
});
