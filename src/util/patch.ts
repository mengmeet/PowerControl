import { findModuleChild, afterPatch } from "@decky/ui";
import { Backend } from "./backend";
import { setGpuFreq } from "./backend";
import { APPLYTYPE, GPUMODE, GPUPerformanceLevel, Patch } from "./enum";
import { Settings } from "./settings";
import { RunningApps } from "./pluginMain";
import { BatteryStateChange, SteamUtils } from ".";
import { localizationManager, localizeStrEnum } from "../i18n";

export class QAMPatch {
  private static TDP_Patch: TDPPatch;
  private static GPUPerformance_Patch: GPUPerformancePatch;
  private static patchResult: { [patchName: string]: Boolean } = {};
  public static perfStore: any;
  public static async init() {
    try {
      const maxAttempts = 10;
      const retryDelayMs = 100;
      let perfStoreClass: any;
      let perfStore: any;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        perfStoreClass = findModuleChild((m: any) => {
          if (!m || typeof m !== "object") return undefined;
          for (const prop in m) {
            if (
              typeof m[prop]?.prototype?.SetFPSLimit === "function" &&
              typeof m[prop]?.Get === "function"
            ) {
              return m[prop];
            }
          }
        });
        perfStore = perfStoreClass?.Get();
        if (perfStore) break;
        if (attempt + 1 < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
      }

      if (!perfStore) {
        console.warn("Steam performance store unavailable; skipping QAM patches");
        return;
      }

      this.perfStore = perfStore;
      this.TDP_Patch = new TDPPatch();
      this.TDP_Patch.init(perfStoreClass);
      this.GPUPerformance_Patch = new GPUPerformancePatch();
      this.GPUPerformance_Patch.init(perfStoreClass);
      this.patch();
    } catch (e) {
      console.error(e);
    }
  }

  public static async patch() {
    console.debug("QAM patch");
    this.TDP_Patch.patch((e) => {
      this.patchResult[Patch.TDPPatch] = e;
    });
    this.GPUPerformance_Patch.patch((e) => {
      this.patchResult[Patch.GPUPerformancePatch] = e;
    });
  }

  public static unpatch() {
    console.debug("QAM unpatch");
    this.TDP_Patch?.unpatch();
  }

  public static getPatchResult(patch: string) {
    return this.patchResult?.[patch] ?? false;
  }

  public static setTDP(tdp: number) {
    this.TDP_Patch?.setTDP(tdp);
  }

  public static setTDPEanble(isEnable: boolean) {
    this.TDP_Patch?.setTDPEanble(isEnable);
  }

  public static syncTDP(tdp: number | undefined, enabled: boolean) {
    this.TDP_Patch?.syncTDP(tdp, enabled);
  }

  public static setTDPRange(min?: number, max?: number) {
    this.TDP_Patch?.setTDPRange(min, max);
  }

  public static togglePreferAppProfile(isEnable: boolean) {
    this.TDP_Patch?.togglePreferAppProfile(isEnable);
  }
}

class TDPPatch {
  private perfStoreClass: any;
  private perfStore: any;
  private stateChangeHook: any;
  private batteryChangeHook: any;
  private suspendEndHook: any;
  private tdpPatch: any;
  private profileTogglePatch: any;
  private nativeTdpPatch?: { unpatch(): void };
  private transitionTimer?: ReturnType<typeof setTimeout>;
  private last_ac_state: number = 0;
  private last_active_profile_game_id?: string;
  private last_running_app_id?: string;
  private last_steam_game_id?: string;
  private profileChangePending = false;
  private listening = false;
  private lastSyncKey?: string;
  private lastPassiveSyncKey?: string;
  public init(perfStoreClass: any) {
    this.perfStoreClass = perfStoreClass;
    this.perfStore = perfStoreClass.Get();
    this.last_running_app_id = String(RunningApps.active());
    this.last_steam_game_id = this.current_game_id;
    this.last_active_profile_game_id = this.active_profile_game_id;
  }

  private observeProfile(): boolean {
    const app = String(RunningApps.active());
    const game = this.current_game_id;
    const profile = this.active_profile_game_id;
    const changed = app !== this.last_running_app_id
      || game !== this.last_steam_game_id
      || profile !== this.last_active_profile_game_id;
    this.last_running_app_id = app;
    this.last_steam_game_id = game;
    this.last_active_profile_game_id = profile;
    this.profileChangePending ||= changed;
    return changed;
  }

  private static decodeTdpEdit(payload: unknown) {
    if (typeof payload !== "string" || payload.length > 64) return;
    try {
      const bytes = atob(payload);
      let pos = 0;
      const read = () => {
        let value = 0n;
        for (let i = 0; i < 10 && pos < bytes.length; i++) {
          const byte = bytes.charCodeAt(pos++);
          if (i === 9 && byte > 1) break;
          value |= BigInt(byte & 127) << BigInt(7 * i);
          if (!(byte & 128)) {
            if (i > 0 && byte === 0) break; // Reject non-canonical encodings.
            return value;
          }
        }
        throw new Error("Invalid varint");
      };
      // Steam Settings.SetSetting: one SteamOS setting gRPC field.
      const tag = read();
      const value = read();
      if (pos !== bytes.length) return;
      if (tag === 22002n * 8n && value > 0n && value <= 2147483647n) {
        return { tdp: Number(value) };
      }
      if (tag === 22001n * 8n && (value === 0n || value === 1n)) {
        return { enabled: value === 1n };
      }
    } catch {
      // Other Steam Settings messages are not TDP edits.
    }
    return undefined;
  }

  private applyTDP = () => {
    if (!this.listening || !Settings.ensureEnable()) return;
    this.lastSyncKey = undefined;
    void Backend.applySettings(APPLYTYPE.SET_TDP);
  };

  private applyNativeEdit(edit: NonNullable<ReturnType<typeof TDPPatch.decodeTdpEdit>>) {
    if (!this.listening || !Settings.ensureEnable()) return;
    // Steam may report a packed non-Steam shortcut ID while the router
    // reports only an appid. Do not guess which plugin profile to overwrite.
    if (Settings.appOverWrite() && String(RunningApps.active()) !== this.current_game_id) return;

    const savedTdp = Settings.appTDP();
    const savedEnabled = Settings.appTDPEnable();
    const tdp = edit.tdp ?? savedTdp;
    const enabled = edit.enabled ?? savedEnabled;
    if (Settings.appGPUMode() === GPUMODE.AUTO && enabled) {
      const notificationText = localizationManager.getString(localizeStrEnum.AUTO_FREQ_TDP_NOTIF, {
        mode: localizationManager.getString(localizeStrEnum.AUTO_FREQ),
      });
      SteamUtils.simpleToast(notificationText, 3000);
      this.setTDPEanble(false);
      return;
    }
    // This is an outgoing, single-field edit, not the switch's inbound
    // settings snapshot. Save it immediately, even during a transition.
    if (tdp === savedTdp && enabled === savedEnabled) return;
    Settings.saveTDPFromQAM(tdp, enabled);
    this.applyTDP();
  }

  private patchNativeTdpEdits(target: any) {
    if (typeof target?.SetSetting !== "function") return;
    try {
      this.nativeTdpPatch = afterPatch(target, "SetSetting", ([payload]: unknown[], ret: unknown) => {
        try {
          const edit = TDPPatch.decodeTdpEdit(payload);
          if (edit) this.applyNativeEdit(edit);
        } catch (e) {
          console.warn("PowerControl: Steam TDP edit was not mirrored", e);
        }
        return ret;
      });
    } catch (e) {
      console.warn("PowerControl: native TDP edit hook unavailable", e);
    }
  }

  public setTDP(tdp: number) {
    const settings = this.perfStore?.msgSettingsPerApp;
    if (settings && typeof settings.tdp_limit === "number" && tdp > 0) {
      if (settings.tdp_limit !== tdp) settings.tdp_limit = tdp;
    }
  }

  public setTDPEanble(isEnable: boolean) {
    const settings = this.perfStore?.msgSettingsPerApp;
    if (settings && typeof settings.is_tdp_limit_enabled === "boolean") {
      if (settings.is_tdp_limit_enabled !== isEnable) settings.is_tdp_limit_enabled = isEnable;
    }
  }

  public syncTDP(tdp: number | undefined, enabled: boolean) {
    const key = JSON.stringify([String(RunningApps.active()), this.current_game_id,
      this.active_profile_game_id, tdp, enabled]);
    if (this.lastSyncKey === key) return;
    const settings = this.perfStore?.msgSettingsPerApp;
    if (typeof settings?.is_tdp_limit_enabled !== "boolean") return;
    this.lastSyncKey = key;
    if (tdp !== undefined) this.setTDP(tdp);
    this.setTDPEanble(enabled);
  }

  public setTDPRange(min?: number, max?: number) {
    if (
      min &&
      this.perfStore?.msgLimits?.tdp_limit_min &&
      this.perfStore.msgLimits.tdp_limit_min !== min
    ) {
      this.perfStore.msgLimits.tdp_limit_min = min;
    }
    if (
      max &&
      this.perfStore?.msgLimits?.tdp_limit_max &&
      this.perfStore.msgLimits.tdp_limit_max !== max
    ) {
      this.perfStore.msgLimits.tdp_limit_max = max;
    }
  }

  private get active_profile_game_id(): string | undefined {
    const id = this.perfStore?.m_msgState?.active_profile_game_id;
    return id == null ? undefined : String(id);
  }

  private set active_profile_game_id(game_id: string) {
    const state = this.perfStore?.m_msgState;
    if (state && this.active_profile_game_id !== game_id) {
      this.last_active_profile_game_id = game_id;
      state.active_profile_game_id = game_id;
    }
  }

  private get current_game_id() {
    return String(this.perfStore?.m_msgState?.current_game_id ?? "769");
  }

  public togglePreferAppProfile(isEnable: boolean) {
    // console.log(
    //   `PtoQ.2 >>>> _current_game_id :${this.current_game_id}, _active_profile_game_id :${this.active_profile_game_id}`
    // );
    if (isEnable) {
      if (this.active_profile_game_id !== this.current_game_id) {
        // console.log(
        //   `PtoQ.3 >>>>  set active_profile_game_id to qam :${this.current_game_id}`
        // );
        this.active_profile_game_id = this.current_game_id;
      }
    } else {
      // console.log(`PtoQ.3 >>>> set active_profile_game_id to qam :769; active_profile_game_id :${this.active_profile_game_id}`);
      if (this.active_profile_game_id !== "769") {
        this.active_profile_game_id = "769";
      }
    }
  }

  public patch(patchCallBack: (isPatchSuccess: boolean) => void) {
    try {
      //tdp最大值修补
      this.tdpPatch = afterPatch(
        this.perfStoreClass,
        "Get",
        (_: any[], ret: any) => {
          try {
            const limits = this.perfStore?.msgLimits;
            if (typeof limits?.tdp_limit_max === "number") {
              limits.tdp_limit_max = Settings.getTDPMax();
            }
            if (typeof limits?.tdp_limit_min === "number") {
              limits.tdp_limit_min = Settings.getTDPMin();
            }
          } catch (e) {
            console.error(`tdp 范围修补失败: ${e}`);
            patchCallBack(false);
          }
          return ret;
        }
      );

      const _applyTDP = async () => {
        setTimeout(() => {
          this.applyTDP();
        }, 1000);
      }

      //挂起恢复时修改一次TDP
      this.suspendEndHook = SteamUtils.RegisterForOnResumeFromSuspend(_applyTDP);

      if (typeof this.perfStoreClass.prototype?.SetGameSpecificProfileEnabled === "function") {
        this.profileTogglePatch = afterPatch(this.perfStoreClass.prototype,
          "SetGameSpecificProfileEnabled", ([enabled]: unknown[], ret: unknown) => {
            if (typeof enabled === "boolean" && Settings.ensureEnable() &&
                String(RunningApps.active()) === this.current_game_id &&
                Settings.appOverWrite() !== enabled) {
              Settings.ensureApp();
              Settings.saveOverWrite(enabled);
              this.profileChangePending = true;
            }
            return ret;
          });
      }

      this.listening = true;
      this.patchNativeTdpEdits((SteamClient as any).Settings);
      this.stateChangeHook = SteamClient.System.Perf.RegisterForStateChanges(() => {
        if (!this.listening) return;
        this.observeProfile();
        if (this.transitionTimer !== undefined) clearTimeout(this.transitionTimer);
        this.transitionTimer = setTimeout(() => {
          this.transitionTimer = undefined;
          if (!this.listening || !Settings.ensureEnable()) return;
          this.observeProfile();
          const steam = this.perfStore?.msgSettingsPerApp;
          const pending = this.profileChangePending;
          this.profileChangePending = false;
          if (typeof steam?.is_tdp_limit_enabled !== "boolean") return;
          const tdp = Settings.appTDP();
          const enabled = Settings.appTDPEnable();
          const mismatch = steam.is_tdp_limit_enabled !== enabled ||
            (enabled && typeof steam.tdp_limit === "number" &&
             steam.tdp_limit > 0 && steam.tdp_limit !== tdp);
          const key = mismatch ? JSON.stringify([
            this.last_running_app_id, this.last_steam_game_id,
            this.last_active_profile_game_id, tdp, enabled,
            steam.tdp_limit, steam.is_tdp_limit_enabled,
          ]) : undefined;
          const repeated = key === this.lastPassiveSyncKey;
          this.lastPassiveSyncKey = key;
          // A client without an explicit edit hook may still expose a native
          // slider we do not understand. Do not fight it on same-profile changes.
          if (pending || (this.nativeTdpPatch && mismatch && !repeated)) {
            // Never persist an inbound snapshot, even when its app/profile IDs
            // have already settled. Steam can deliver the TDP refresh later.
            this.applyTDP();
          }
        }, 500);
      });

      //某些机型充电状态改变时tdp会重置，应用一次tdp
      this.batteryChangeHook =
        SteamClient.System.RegisterForBatteryStateChanges(
          (steamBattery: BatteryStateChange) => {
            /*
                console.log("SteamBattery Information:");
                console.log("bHasBattery:", steamBattery.bHasBattery);
                console.log("bShutdownRequested:", steamBattery.bShutdownRequested);
                console.log("eACState:", steamBattery.eACState);
                console.log("eBatteryState:", steamBattery.eBatteryState);
                console.log("flLevel:", steamBattery.flLevel);
                console.log("nSecondsRemaining:", steamBattery.nSecondsRemaining);
                console.log("\n");
                */
            if (this.last_ac_state != steamBattery.eACState) {
              this.last_ac_state = steamBattery.eACState;
              setTimeout(() => {
                this.applyTDP();
              }, 500);
            }
          }
        );
      patchCallBack(true);
    } catch (e) {
      console.error(e);
      patchCallBack(false);
    }
  }

  public unpatch() {
    this.listening = false;
    if (this.transitionTimer !== undefined) clearTimeout(this.transitionTimer);
    this.nativeTdpPatch?.unpatch();
    this.nativeTdpPatch = undefined;
    this.stateChangeHook?.unregister();
    this.suspendEndHook?.unregister();
    this.batteryChangeHook?.unregister();
    this.tdpPatch?.unpatch();
    this.profileTogglePatch?.unpatch();
  }
}

class GPUPerformancePatch {
  private perfStoreClass: any;
  private perfStore: any;
  private stateChangeHook: any;
  private gpuClockPatch: any;
  private applyCount: number = 0;
  private last_gpu_performance_manual_mhz: number = 0;
  private last_gpu_performance_level: GPUPerformanceLevel =
    GPUPerformanceLevel.DISABLE;
  public init(perfStoreClass: any) {
    this.perfStoreClass = perfStoreClass;
    this.perfStore = perfStoreClass.Get();
  }
  private applyGPUFreq = () => {
    //其他模式时防止原生设置改变频率
    if (Settings.appGPUMode() != GPUMODE.NATIVE) {
      return;
    }

    if (
      GPUPerformanceLevel.ENABLE ==
      this.perfStore?.msgSettingsPerApp?.gpu_performance_level
    ) {
      setGpuFreq(
        this.perfStore.msgSettingsPerApp.gpu_performance_manual_mhz ?? 0
      );
    } else {
      setGpuFreq(0);
    }
  };
  private onGpuModeChange = () => {
    //插件设置切换回原生时主动应用一次
    if (Settings.appGPUMode() == GPUMODE.NATIVE) {
      this.applyGPUFreq();
    }
  };
  public patch(patchCallBack: (isPatchSuccess: boolean) => void) {
    try {
      //gpu范围修补
      this.gpuClockPatch = afterPatch(
        this.perfStoreClass,
        "Get",
        (_: any[], ret: any) => {
          try {
            if (Backend.data.hasGpuMax()) {
              this.perfStore.msgLimits.gpu_performance_manual_max_mhz =
                Backend.data.getGpuMax();
              this.perfStore.msgLimits.gpu_performance_manual_min_mhz =
                Backend.data.getGpuMin();
              if (!this.perfStore.msgLimits.gpu_performance_manual_mhz) {
                this.perfStore.msgLimits.gpu_performance_manual_mhz =
                  Backend.data.getGpuMin();
              }
            } else {
              console.error("未获取到gpu频率范围,结束修补");
              patchCallBack(false);
            }
          } catch (e) {
            console.error(`gpu范围修补失败: ${e}`);
            patchCallBack(false);
          }
          return ret;
        }
      );
      //状态改变时gpu频率发生变化则修改gpu频率
      this.stateChangeHook = SteamClient.System.Perf.RegisterForStateChanges(
        () => {
          this.applyCount++;
          setTimeout(() => {
            this.applyCount--;
            if (this.applyCount) return;
            if (
              this.last_gpu_performance_level !=
              this.perfStore.msgSettingsPerApp.gpu_performance_level ||
              this.last_gpu_performance_manual_mhz !=
              this.perfStore.msgSettingsPerApp.gpu_performance_manual_mhz
            ) {
              this.last_gpu_performance_manual_mhz =
                this.perfStore.msgSettingsPerApp.gpu_performance_manual_mhz;
              this.last_gpu_performance_level = this.perfStore.msgSettingsPerApp
                .gpu_performance_level as GPUPerformanceLevel;
              this.applyGPUFreq();
            }
          }, 300);
        }
      );
      Settings.addGpuModeEventListener(this.onGpuModeChange);
      patchCallBack(true);
    } catch (e) {
      console.error(e);
      patchCallBack(false);
    }
  }

  public unpatch() {
    this.stateChangeHook?.unregister();
    this.gpuClockPatch?.unpatch();
    Settings.removeGpuModeEventListener(this.onGpuModeChange);
  }
}
