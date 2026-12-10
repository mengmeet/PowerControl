import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const source = read("../src/util/settings.ts");
const methodStart = source.indexOf("  public static ensureApp(): AppSetting");
const methodEnd = source.indexOf("  // static ensureAppID", methodStart);
assert.ok(methodStart >= 0 && methodEnd > methodStart);

const steamSource = read("../src/util/steamClient.ts");
const enumStart = steamSource.indexOf("export enum EACState");
const enumEnd = steamSource.indexOf("export enum EBatteryState", enumStart);
assert.ok(enumStart >= 0 && enumEnd > enumStart);
// The CI Node runtime only strips types; it does not transform TS enums.
const enumBody = steamSource.slice(enumStart, enumEnd).match(/EACState\s*\{([^}]+)\}/);
assert.ok(enumBody);
const acStates = Object.fromEntries(
  enumBody[1].split(",").map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const member = /^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(\d+)$/.exec(entry);
    assert.ok(member, `Unexpected EACState member: ${entry}`);
    return [member[1], Number(member[2])];
  }),
);
for (const name of ["Unknown", "Disconnected", "Connected", "ConnectedSlow"]) {
  assert.ok(Number.isInteger(acStates[name]), `Missing EACState.${name}`);
}
const compiledSettings = stripTypeScriptTypes(
  "class Settings {\n" + source.slice(methodStart, methodEnd) + "\n}\nSettings;",
);

function selectProfile(state, { overwrite = true, perGame = true } = {}) {
  const ac = { profile: "AC" };
  const battery = { profile: "Battery" };
  const defaults = { profile: "Default" };
  const profile = { acStateOverwrite: overwrite, acStting: ac, batSetting: battery, defaultSettig: defaults };
  const Settings = vm.runInNewContext(compiledSettings, {
    DEFAULT_APP: "769",
    RunningApps: { active: () => "100" },
    ACStateManager: { getACState: () => state },
    EACState: acStates,
  });
  Settings._instance = { data: { perApp: { "100": perGame ? profile : {}, "769": profile } } };
  Settings.ensureAppID = () => perGame ? "100" : "769";
  return Settings.ensureApp();
}

test("AC templates apply on both normal and slow chargers", () => {
  for (const state of [acStates.Connected, acStates.ConnectedSlow]) {
    assert.equal(selectProfile(state).profile, "AC");
    assert.equal(selectProfile(state, { perGame: false }).profile, "AC");
  }
});

test("disconnected and unknown states preserve the battery fallback", () => {
  for (const state of [acStates.Disconnected, acStates.Unknown, 99]) {
    assert.equal(selectProfile(state).profile, "Battery");
  }
});

test("disabling AC/battery overrides keeps the default profile", () => {
  for (const state of [acStates.Disconnected, acStates.ConnectedSlow]) {
    assert.equal(selectProfile(state, { overwrite: false }).profile, "Default");
  }
});
