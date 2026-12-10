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
const acStates = vm.runInNewContext(
  stripTypeScriptTypes(
    steamSource.slice(enumStart, enumEnd).replace("export enum", "enum"),
    { mode: "transform" },
  ) + "\nEACState;",
);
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
