import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../src/util/patch.ts", import.meta.url), "utf8");
const classSource = source.slice(source.indexOf("export class QAMPatch"), source.indexOf("\nclass TDPPatch")).replace("export class", "class");
const code = stripTypeScriptTypes(classSource) + "\nQAMPatch;";

function makeHarness(modules) {
  let calls = 0;
  const warnings = [];
  const yields = [];
  const initialized = [];
  const patched = [];
  const applied = [];
  function patchType(name) {
    return class {
      init(store) { initialized.push([name, store]); }
      patch(report) { patched.push(name); report(true); }
      setTDP(value) { applied.push(value); }
    };
  }
  const patch = vm.runInNewContext(code, {
    findModuleChild: (match) => match(modules[Math.min(calls++, modules.length - 1)]),
    setTimeout: (fn, delay) => { yields.push(delay); queueMicrotask(fn); },
    console: { debug() {}, warn: (msg) => warnings.push(msg), error: (err) => { throw err; } },
    TDPPatch: patchType("tdp"),
    GPUPerformancePatch: patchType("gpu"),
    Patch: { TDPPatch: "tdp", GPUPerformancePatch: "gpu" },
  });
  return { patch, warnings, yields, initialized, patched, applied, calls: () => calls };
}

const instance = {};
class ValidStore { static Get() { return instance; } SetFPSLimit() {} }

test("ready Stable store patches both paths without delaying", async () => {
  const h = makeHarness([{ store: ValidStore }]);
  await h.patch.init();
  h.patch.setTDP(15);
  assert.equal(h.patch.perfStore, instance);
  assert.equal(h.calls(), 1);
  assert.deepEqual(h.yields, []);
  assert.deepEqual(h.patched, ["tdp", "gpu"]);
  assert.equal(h.patch.getPatchResult("tdp"), true);
  assert.deepEqual(h.applied, [15]);
});

test("store becoming ready after a retry still patches", async () => {
  class PendingStore { static Get() { return undefined; } SetFPSLimit() {} }
  const h = makeHarness([null, { store: PendingStore }, { store: ValidStore }]);
  await h.patch.init();
  assert.equal(h.calls(), 3);
  assert.deepEqual(h.yields, [100, 100]);
  assert.deepEqual(h.patched, ["tdp", "gpu"]);
});

test("missing/incompatible store exits after ten attempts without patching", async () => {
  class WrongStore { SetFPSLimit() {} }
  const h = makeHarness([{ store: WrongStore }]);
  await h.patch.init();
  assert.equal(h.calls(), 10);
  assert.equal(h.yields.length, 9);
  assert.equal(h.warnings.length, 1);
  assert.deepEqual(h.initialized, []);
  assert.deepEqual(h.patched, []);
  assert.equal(h.patch.getPatchResult("tdp"), false);
  assert.doesNotThrow(() => {
    h.patch.setTDP(15);
    h.patch.setTDPEanble(false);
    h.patch.setTDPRange(5, 22);
    h.patch.togglePreferAppProfile(false);
  });
});
