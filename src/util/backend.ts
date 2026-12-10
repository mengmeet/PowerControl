import { APPLYTYPE, FAN_PWM_MODE, FANMODE, GPUMODE, Patch } from "./enum";
import { FanControl, PluginManager } from "./pluginMain";
import { FanSetting, Settings, SettingsData } from "./settings";
import {
  DEFAULT_TDP_MAX,
  DEFAULT_TDP_MIN,
  FanPosition,
  QAMPatch,
  SteamUtils,
  SystemInfo,
} from ".";
import { JsonSerializer } from "typescript-json-serializer";
import { callable } from "@decky/api";
import { Logger } from "./logger";
import { CPUCoreInfo, CPUCoreTypeInfo, CPUTopologyForUI, FanConfig } from "../types";
import { getVersionCache, setVersionCache } from "./versionCache";
const serializer = new JsonSerializer();

type InitCallable = () => Promise<(typeof BackendData.DEFAULTS)[keyof typeof BackendData.DEFAULTS]>;

interface InitConfigItem {
  callable: InitCallable;
}

// Proxy methods type definition
type ProxyMethods<T> = {
  [K in keyof T as `get${Capitalize<K & string>}`]: () => T[K];
} & {
  [K in keyof T as `has${Capitalize<K & string>}`]: () => boolean;
};

// Backend API callable functions
export const getCpuMaxNum = callable<[], number>("get_cpuMaxNum");
export const getTdpMax = callable<[], number>("get_tdpMax");
export const getTdpMin = callable<[], number>("get_tdpMin");
export const getGpuFreqRange = callable<[], number[]>("get_gpuFreqRange");
export const getFanConfigList = callable<[], FanConfig[]>("get_fanConfigList");
export const supportsSMT = callable<[], boolean>("supports_smt");
export const getVersion = callable<[], string>("get_version");
export const getAvailableGovernors = callable<[], string[]>("get_available_governors");
export const supportedEpp = callable<[], boolean>("supported_epp");
export const getEppModes = callable<[], string[]>("get_epp_modes");
export const getCurrentEpp = callable<[], string | null>("get_current_epp");
export const getCpuVendor = callable<[], string>("get_cpu_vendor");
export const supportsBypassCharge = callable<[], boolean>("supports_bypass_charge");
export const supportsChargeLimit = callable<[], boolean>("supports_charge_limit");
export const supportsResetChargeLimit = callable<[], boolean>("supports_reset_charge_limit");
export const softwareChargeLimit = callable<[], boolean>("software_charge_limit");
export const supportsSchedExt = callable<[], boolean>("supports_sched_ext");
export const getSchedExtList = callable<[], string[]>("get_sched_ext_list");
export const getCurrentSchedExtScheduler = callable<[], string>("get_current_sched_ext_scheduler");
export const getCpuCoreInfo = callable<[], CPUCoreInfo>("get_cpu_core_info");
export const getCpuGovernor = callable<[], string>("get_cpu_governor");
export const getFanRPM = callable<[number], number>("get_fanRPM");
export const getFanTemp = callable<[number], number>("get_fanTemp");
export const getFanIsAuto = callable<[number], boolean>("get_fanIsAuto");
export const setSmt = callable<[boolean], void>("set_smt");
export const setCpuOnline = callable<[number], void>("set_cpuOnline");
export const setCpuBoost = callable<[boolean], void>("set_cpuBoost");
export const setCpuTDP = callable<[number], void>("set_cpuTDP");
export const setCpuTDPUnlimited = callable<[], boolean>("set_cpuTDP_unlimited");
export const setGpuFreq = callable<[number], void>("set_gpuFreq");
export const setGpuFreqRange = callable<[number, number], void>("set_gpuFreqRange");
export const setGpuAuto = callable<[boolean], void>("set_gpuAuto");
export const setGpuAutoFreqRange = callable<[number, number], void>("set_gpuAutoFreqRange");
export const setFanAuto = callable<[number, boolean], void>("set_fanAuto");
export const setFanPercent = callable<[number, number], void>("set_fanPercent");
export const setFanCurve = callable<[number, number[], number[]], void>("set_fanCurve");
export const receiveSuspendEvent = callable<[], void>("receive_suspendEvent");
export const getLatestVersion = callable<[], string>("get_latest_version");
export const updateLatest = callable<[], any>("update_latest");
export const fixGpuFreqSlider = callable<[], any>("fix_gpuFreqSlider");
export const getRyzenadjInfo = callable<[], string>("get_ryzenadj_info");
export const checkRyzenadjCoall = callable<[], boolean>("check_ryzenadj_coall");
export const setRyzenadjUndervolt = callable<[boolean, number], boolean>("set_ryzenadj_undervolt");
export const getRaplInfo = callable<[], string>("get_rapl_info");
export const getPowerInfo = callable<[], string>("get_power_info");

export type TdpBackendInfo = {
  id: string;
  available: boolean;
  vendorHint?: string;
};

export type TdpBackendsResponse = {
  available: TdpBackendInfo[];
  current: string;
  effective: string;
  active: string;
  vendorHint: string;
};

export const getTdpBackends = callable<[], TdpBackendsResponse>("get_tdp_backends");
export const setTdpBackend = callable<[string], boolean>("set_tdp_backend");
export const setSettings = callable<[any], void>("set_settings");
export const getSettings = callable<[], string>("get_settings");
export const getMaxPerfPct = callable<[], number>("get_max_perf_pct");
export const setMaxPerfPct = callable<[number], any>("set_max_perf_pct");
export const setAutoCpumaxPct = callable<[boolean], any>("set_auto_cpumax_pct");
export const setBypassCharge = callable<[boolean], any>("set_bypass_charge");
export const getBypassCharge = callable<[], boolean>("get_bypass_charge");
export const setChargeLimit = callable<[number], any>("set_charge_limit");
export const resetChargeLimit = callable<[], any>("reset_charge_limit");
export const setSchedExtScheduler = callable<[string, string?], boolean>("set_sched_ext_scheduler");
export const setCpuGovernorCallable = callable<[string], boolean>("set_cpu_governor");
export const setEpp = callable<[string], boolean>("set_epp");
export const logInfo = callable<[string], any>("log_info");
export const logError = callable<[string], any>("log_error");
export const logWarn = callable<[string], any>("log_warn");
export const logDebug = callable<[string], any>("log_debug");
export const setCpuFreqByCoreType = callable<[Record<string, number>], boolean>("set_cpu_freq_by_core_type");
export const startGpuNotify = callable<[], any>("start_gpu_notify");
export const stopGpuNotify = callable<[], any>("stop_gpu_notify");
export const checkFileExist = callable<[string], boolean>("check_file_exist");
export const supportsNativeGpuSlider = callable<[], boolean>("supports_native_gpu_slider");
export const supportsNativeTdpLimit = callable<[], boolean>("supports_native_tdp_limit");
export const getCpuTopologyForUI = callable<[], CPUTopologyForUI>("get_cpu_topology_for_ui");
export const setCpuOnlineList = callable<[number[]], boolean>("set_cpu_online_list");


const defaultCpuCoreInfo: CPUCoreInfo = {
  is_heterogeneous: false,
  vendor: "Unknown",
  architecture_summary: "Traditional Architecture",
  core_types: {} as Record<string, CPUCoreTypeInfo>
};

const defaultCpuTopologyForUI: CPUTopologyForUI = {
  cores: [],
  core_types: [],
  is_heterogeneous: false,
};


export class BackendData {
  // 使用 Map 存储数据和状态
  private data = new Map<string, any>();
  private loadedFlags = new Set<string>();
  private errors = new Map<string, Error>();

  // timeout wrapper for initialization
  private withTimeout<T>(promise: Promise<T>, timeoutMs: number, key: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`[${key}] Timeout after ${timeoutMs}ms`));
      }, timeoutMs);

      promise
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((error) => {
          clearTimeout(timer);
          reject(error);
        });
    });
  }

  // 通用的获取方法
  private get<T>(key: string, defaultValue?: T): T {
    return this.data.get(key) ?? defaultValue;
  }

  // 通用的检查方法
  private has(key: string): boolean {
    return this.loadedFlags.has(key);
  }

  // 通用的设置方法
  private set<T>(key: string, value: T, error?: Error) {
    if (error) {
      this.errors.set(key, error);
      this.loadedFlags.delete(key);
      this.data.set(key, this.getDefaultValue(key));
    } else {
      this.data.set(key, value);
      this.loadedFlags.add(key);
      this.errors.delete(key);
    }
  }

  // GPU 频率范围缓存
  private gpuFreqCache: number[] | null = null;

  // 获取并缓存 GPU 频率范围（只调用一次后端接口）
  private async getGpuFreqRangeOnce(): Promise<number[]> {
    if (!this.gpuFreqCache) {
      this.gpuFreqCache = await getGpuFreqRange();
    }
    return this.gpuFreqCache;
  }

  // 获取默认值 设置 as 类型用于 InitCallable 推断类型
  public static readonly DEFAULTS = {
    cpuMaxNum: 0 as number,
    tdpMax: 0 as number,
    tdpMin: 0 as number,
    gpuMin: 0 as number,
    gpuMax: 0 as number,
    fanConfigs: [] as FanConfig[],
    currentVersion: "" as string,
    latestVersion: "" as string,
    supportCPUMaxPct: false as boolean,
    systemInfo: undefined as SystemInfo | undefined,
    availableGovernors: [] as string[],
    currentGovernor: "" as string,
    supportsEpp: false as boolean,
    eppModes: [] as string[],
    currentEpp: null as string | null,
    cpuVendor: "" as string,
    cpuCoreInfo: defaultCpuCoreInfo,
    supportsBypassCharge: false as boolean,
    supportsChargeLimit: false as boolean,
    supportsResetChargeLimit: false as boolean,
    supportsSoftwareChargeLimit: false as boolean,
    supportsSteamosManager: false as boolean,
    supportsNativeGpuSlider: false as boolean,
    supportsNativeTdpLimit: false as boolean,
    schedExtSupport: false as boolean,
    availableSchedExtSchedulers: [] as string[],
    currentSchedExtScheduler: "" as string,
    supportsSMT: false as boolean,
    supportsRyzenadjCoall: false as boolean,
    cpuTopologyForUI: defaultCpuTopologyForUI
  } as const;

  private getDefaultValue(key: string) {
    return BackendData.DEFAULTS[key as keyof typeof BackendData.DEFAULTS];
  }

  // 极简的初始化配置
  private initConfig: { [K in keyof typeof BackendData.DEFAULTS]: InitConfigItem } = {
    cpuMaxNum: { callable: getCpuMaxNum },
    tdpMax: { callable: getTdpMax },
    tdpMin: { callable: getTdpMin },
    gpuMin: {
      callable: async () => {
        const [min] = await this.getGpuFreqRangeOnce();
        return min;
      }
    },
    gpuMax: {
      callable: async () => {
        const [, max] = await this.getGpuFreqRangeOnce();
        return max;
      }
    },
    fanConfigs: { callable: getFanConfigList },
    supportsSMT: { callable: supportsSMT },
    supportCPUMaxPct: { callable: () => getMaxPerfPct().then(v => v > 0) },
    currentVersion: { callable: getVersion },
    systemInfo: { callable: () => SteamUtils.getSystemInfo() },
    availableGovernors: { callable: getAvailableGovernors },
    supportsEpp: { callable: supportedEpp },
    eppModes: { callable: getEppModes },
    currentEpp: { callable: getCurrentEpp },
    cpuVendor: { callable: getCpuVendor },
    cpuCoreInfo: { callable: getCpuCoreInfo },
    latestVersion: { callable: getLatestVersion },
    supportsBypassCharge: { callable: supportsBypassCharge },
    supportsChargeLimit: { callable: supportsChargeLimit },
    supportsResetChargeLimit: { callable: supportsResetChargeLimit },
    supportsSoftwareChargeLimit: { callable: softwareChargeLimit },
    supportsSteamosManager: { callable: () => checkFileExist("/usr/bin/steamosctl") },
    supportsNativeGpuSlider: { callable: supportsNativeGpuSlider },
    supportsNativeTdpLimit: { callable: supportsNativeTdpLimit },
    currentGovernor: { callable: getCpuGovernor },
    schedExtSupport: { callable: supportsSchedExt },
    availableSchedExtSchedulers: { callable: getSchedExtList },
    currentSchedExtScheduler: { callable: getCurrentSchedExtScheduler },
    supportsRyzenadjCoall: { callable: checkRyzenadjCoall },
    cpuTopologyForUI: { callable: getCpuTopologyForUI }
  };

  // 主初始化方法
  public async init() {
    // Check version cache first to avoid excessive API requests
    // 优先检查版本缓存以避免过度的 API 请求
    const versionCache = getVersionCache();
    if (versionCache) {
      console.info("Using cached version data");
      this.set('currentVersion', versionCache.currentVersion);
      this.set('latestVersion', versionCache.latestVersion);
    }

    // 并行执行所有基础初始化
    const tasks = Object.entries(this.initConfig).map(([key, config]) => {
      // Skip version fields if already loaded from cache
      // 如果已从缓存加载版本字段，则跳过
      if (versionCache && (key === 'latestVersion')) {
        return Promise.resolve();
      }
      return this.initField(key, config);
    });

    await Promise.allSettled(tasks);

    // Always update the version cache after init so that the UI
    // picks up the correct currentVersion (e.g. after an OTA update).
    const currentVer = this.get<string>('currentVersion', '');
    const latestVer = this.get<string>('latestVersion', '');
    if (currentVer && latestVer) {
      setVersionCache(currentVer, latestVer);
    }
  }

  // 极简的字段初始化方法
  private async initField(key: string, config: InitConfigItem) {
    const startTime = Date.now();
    console.log(`[BackendData] 开始初始化: ${key}`);

    try {
      // timeout
      const result = await this.withTimeout(config.callable(), 8000, key);
      this.set(key, result);
      console.log(`[BackendData] 初始化成功: ${key}, 耗时: ${Date.now() - startTime}ms`);
    } catch (error) {
      const elapsed = Date.now() - startTime;
      const errorMsg = error instanceof Error ? error.message : String(error);
      console.error(`[BackendData] 初始化 ${key} 失败 (耗时: ${elapsed}ms):`, errorMsg);
      logError(`初始化 ${key} 失败 (耗时: ${elapsed}ms): ${errorMsg}`);
      this.set(key, this.getDefaultValue(key), error as Error);
    }
  }

  constructor() {
    return new Proxy(this, {
      get(target, prop) {
        const propStr = prop.toString();

        if (propStr.startsWith('get') && propStr.length > 3) {
          const fieldName = propStr.slice(3);
          const actualFieldName = fieldName.charAt(0).toLowerCase() + fieldName.slice(1);
          if (actualFieldName in BackendData.DEFAULTS) {
            return () => target.data.get(actualFieldName) ?? BackendData.DEFAULTS[actualFieldName as keyof typeof BackendData.DEFAULTS];
          }
        }

        if (propStr.startsWith('has') && propStr.length > 3) {
          const fieldName = propStr.slice(3);
          const actualFieldName = fieldName.charAt(0).toLowerCase() + fieldName.slice(1);
          if (actualFieldName in BackendData.DEFAULTS) {
            return () => target.loadedFlags.has(actualFieldName);
          }
        }

        return target[prop as keyof BackendData];
      }
    }) as this & ProxyMethods<typeof BackendData.DEFAULTS>;
  }

  // 刷新 EPP 模式（保持现有方法）
  public async refreshEPPModes(): Promise<void> {
    await this.initField('eppModes', this.initConfig.eppModes);
    await this.initField('currentEpp', this.initConfig.currentEpp);
  }

  public async refreshTdpRange(): Promise<void> {
    await this.initField("tdpMax", this.initConfig.tdpMax);
    await this.initField("tdpMin", this.initConfig.tdpMin);
  }

  public getFanMAXPRM(index: number) {
    const fanConfigs = this.get<any[]>('fanConfigs', []);
    if (this.has('fanConfigs')) {
      return fanConfigs?.[index]?.fan_max_rpm ?? 0;
    }
    return 0;
  }

  public getFanCount() {
    const fanConfigs = this.get<any[]>('fanConfigs', []);
    if (this.has('fanConfigs')) {
      return fanConfigs?.length ?? 0;
    }
    return 0;
  }

  public getFanName(index: number) {
    const fanConfigs = this.get<any[]>('fanConfigs', []);
    if (this.has('fanConfigs')) {
      return fanConfigs?.[index]?.fan_name ?? "Fan";
    }
    return "Fan";
  }

  public getFanConfigs() {
    if (this.has('fanConfigs')) {
      return this.get<any[]>('fanConfigs', []);
    }
    return [];
  }

  public getFanPwmMode(index: number) {
    const fanConfigs = this.get<any[]>('fanConfigs', []);
    if (this.has('fanConfigs')) {
      return fanConfigs?.[index]?.fan_hwmon_mode ?? 0;
    }
    return 0;
  }

  public getFanFixedTemps(index: number): number[] | undefined {
    const fanConfigs = this.get<any[]>('fanConfigs', []);
    if (this.has('fanConfigs')) {
      const temps = fanConfigs?.[index]?.fan_fixed_temps;
      if (temps instanceof Array && temps.length > 0) {
        return temps;
      }
    }
    return undefined;
  }

  public getFanHwmonDefaultCurve(
    index: number
  ): { speedValue: number; tempValue: number }[] {
    const result: { speedValue: number; tempValue: number }[] = [];
    const fanConfigs = this.get<any[]>('fanConfigs', []);
    if (this.has('fanConfigs')) {
      const defaultCurve = fanConfigs?.[index]?.fan_default_curve ?? [];
      const pwmWriteMax: number =
        fanConfigs?.[index]?.fan_pwm_write_max ?? 255;
      // console.log(">>>>>>>>>>> getHwmonDefaultCurve", defaultCurve);
      if (defaultCurve instanceof Array && defaultCurve.length > 0) {
        for (let i = 0; i < defaultCurve.length; i++) {
          const pwmValue = defaultCurve[i]?.pwm_value;
          const tempValue = defaultCurve[i]?.temp_value;
          if (pwmValue !== undefined && tempValue !== undefined) {
            result.push({
              speedValue: Math.round((pwmValue / pwmWriteMax) * 100), // pwmValue 转为百分比整数
              tempValue,
            });
          }
        }
      }
    }
    return result;
  }

  public getDefaultFanSetting(index: number): FanSetting | undefined {
    const defaultFanPoints = this.getFanHwmonDefaultCurve(index);
    if (defaultFanPoints.length > 0) {
      const curvePoints: FanPosition[] = defaultFanPoints.map(
        (point) => new FanPosition(point.tempValue, point.speedValue)
      );
      // console.log(">>>>>>>>>> getHwmonAutoFanSetting", curvePoints);
      return new FanSetting(false, FANMODE.CURVE, 50, curvePoints);
    }
    return undefined;
  }

  public async getFanRPM(index: number) {
    var fanPRM: number = 0;
    await getFanRPM(index)
      .then((res) => {
        fanPRM = res;
      })
      .catch((error) => {
        console.error("get_fanRPM error", error);
      });
    return fanPRM;
  }

  public async getFanTemp(index: number) {
    var fanTemp: number = -1;
    await getFanTemp(index)
      .then((res) => {
        fanTemp = res / 1000;
      })
      .catch((error) => {
        console.error("get_fanTemp error", error);
      });
    return fanTemp;
  }

  public async getFanIsAuto(index: number) {
    var fanIsAuto: boolean = false;
    await getFanIsAuto(index)
      .then((res) => {
        fanIsAuto = res;
      })
      .catch((error) => {
        console.error("get_fanIsAuto error", error);
      });
    return fanIsAuto;
  }

  public isHeterogeneousCpu() {
    return this.get<CPUCoreInfo>('cpuCoreInfo', defaultCpuCoreInfo).is_heterogeneous;
  }
}

export class Backend {
  public static data: BackendData & ProxyMethods<typeof BackendData.DEFAULTS>;
  private static lastEnable: boolean = false;
  private static lastTDPEnable: boolean = false;
  private static tdpWriteQueue: Promise<void> = Promise.resolve();
  private static lastGPUMode: GPUMODE = GPUMODE.NOLIMIT;

  public static async init() {
    this.data = new BackendData() as BackendData & ProxyMethods<typeof BackendData.DEFAULTS>;
    await this.data.init();
    Backend.lastEnable = Settings.ensureEnable();
    Backend.lastTDPEnable = Settings.appTDPEnable();
    Backend.lastGPUMode = Settings.appGPUMode() as GPUMODE;
  }

  static {
    this.lastEnable = Settings.ensureEnable();
    this.lastTDPEnable = Settings.appTDPEnable();
    this.lastGPUMode = Settings.appGPUMode() as GPUMODE;
  }

  public static async applySettings(applyTarget: APPLYTYPE) {
    try {
      const currentEnable = Settings.ensureEnable();
      Logger.info(`applySettings: target=${applyTarget} enabled=${currentEnable}`);
      if (!currentEnable) {
        if (currentEnable !== Backend.lastEnable) {
          Backend.resetSettings();
          Backend.lastEnable = currentEnable;
        }
        Logger.info(`Settings is disabled, skip applySettings`);
        return;
      }
      Backend.lastEnable = currentEnable;
      Logger.info(`>>>>>>>>>>>> applySettings ${applyTarget}`);

      if (applyTarget === APPLYTYPE.SET_ALL) {
        // 同步 OverWrite 到 QAM
        QAMPatch.togglePreferAppProfile(Settings.appOverWrite());
      }

      // CPU 相关设置处理
      if (applyTarget === APPLYTYPE.SET_ALL) {
        const cpuHandlers = [
          Backend.handleCPUNum,
          Backend.handleCPUBoost,
          Backend.handleCPUGovernor,
          Backend.handleEPP,
          Backend.handleCpuMaxPerfPct,
          Backend.handleSchedExtScheduler,
          Backend.handleRyzenadjUndervolt,
        ];
        await Promise.all(cpuHandlers.map((handler) => handler()));

        // GPU 相关设置处理
        const gpuHandlers = [Backend.handleGPUMode, Backend.handleGPUSliderFix];
        await Promise.all(gpuHandlers.map((handler) => handler()));

        // TDP 相关设置处理
        await Backend.handleTDPRange();
        await Backend.handleTDP();

        // 风扇控制设置处理
        await Backend.handleFanControl();

        // 电池限制设置处理
        await Backend.handleChargeLimit();
      } else {
        const handler = Backend.settingsHandlers.get(applyTarget);
        if (handler) {
          await handler();
        }
      }
    } catch (error) {
      console.error(`应用设置失败: ${applyTarget}`, error);
    }
  }

  private static async handleCPUNum(): Promise<void> {
    if (Settings.appCoreSelectionEnabled()) {
      await Backend.handleCoreSelection();
      return;
    }
    const cpuNum = Settings.appCpuNum();
    const smt = Settings.appSmt();
    Logger.info(`handleCPUNum: cpuNum = ${cpuNum}, smt = ${smt}`);
    if (cpuNum) {
      await setSmt(smt);
      await setCpuOnline(cpuNum);
    }
  }

  private static async handleCoreSelection(): Promise<void> {
    const selection = Settings.appCpuCoreSelection();
    Logger.info(`handleCoreSelection: selection = ${JSON.stringify(selection)}`);
    if (selection.length > 0) {
      await setCpuOnlineList(selection);
    }
  }

  private static async handleCPUBoost(): Promise<void> {
    const cpuBoost = Settings.appCpuboost();
    if (cpuBoost !== undefined) {
      await setCpuBoost(cpuBoost);
    }
  }

  private static async handleCPUGovernor(): Promise<void> {
    await Backend.handleGovernorAndEPP();
  }

  private static async handleSchedExtScheduler(): Promise<void> {
    const schedExtScheduler = Settings.appSchedExtScheduler();
    if (schedExtScheduler) {
      await setSchedExtScheduler(schedExtScheduler);
    }
  }

  private static async handleCpuMaxPerfPct(): Promise<void> {
    const cpuMaxPerfPct = Settings.appCpuMaxPerfPct();
    const autoCPUMaxPct = Settings.appAutoCPUMaxPct();
    await setAutoCpumaxPct(autoCPUMaxPct);
    if (!autoCPUMaxPct) {
      await setMaxPerfPct(cpuMaxPerfPct);
    }
  }

  private static async handleEPP(): Promise<void> {
    await Backend.handleGovernorAndEPP();
  }

  private static async handleGovernorAndEPP(): Promise<void> {
    const eppMode = Settings.appEPPMode();
    const cpuGovernor = Settings.appCPUGovernor();
    if (cpuGovernor) {
      await setCpuGovernorCallable(cpuGovernor);
      if (cpuGovernor !== "performance") {
        await Backend.data.refreshEPPModes();
      }
    }
    if (eppMode && cpuGovernor !== "performance") {
      console.log(`设置 EPP 模式为: ${eppMode}`);
      await setEpp(eppMode);
    }
  }

  private static async handleGPUMode(): Promise<void> {
    Logger.info(`handleGPUMode: lastGPUMode = ${Backend.lastGPUMode}`);
    const gpuMode = Settings.appGPUMode();
    const gpuFreq = Settings.appGPUFreq();
    const gpuSliderFix = Settings.appGPUSliderFix();
    const gpuAutoMaxFreq = Settings.appGPUAutoMaxFreq();
    const gpuAutoMinFreq = Settings.appGPUAutoMinFreq();
    const gpuRangeMaxFreq = Settings.appGPURangeMaxFreq();
    const gpuRangeMinFreq = Settings.appGPURangeMinFreq();

    if (gpuMode !== Backend.lastGPUMode) {
      if (Backend.lastGPUMode === GPUMODE.NOLIMIT) {
        await startGpuNotify();
      }

      if (gpuMode === GPUMODE.NOLIMIT) {
        await stopGpuNotify();
      }

      Backend.lastGPUMode = gpuMode as GPUMODE;
    } else if (Backend.lastGPUMode === GPUMODE.NOLIMIT) {
      Logger.info(`gpuMode 未变化, 且为 NOLIMIT, 跳过`);
      return;
    }

    switch (gpuMode) {
      case GPUMODE.NOLIMIT:
        await setGpuAuto(false);
        await setGpuFreq(0);
        break;
      case GPUMODE.FIX:
        await setGpuAuto(false);
        await setGpuFreq(gpuFreq);
        break;
      case GPUMODE.NATIVE:
        if (gpuSliderFix) {
          console.log(`原生设置无需处理`);
        }
        break;
      case GPUMODE.AUTO:
        Settings.setTDPEnable(false);
        Settings.setCpuboost(false);
        await setGpuAutoFreqRange(gpuAutoMinFreq, gpuAutoMaxFreq);
        await setGpuAuto(true);
        break;
      case GPUMODE.RANGE:
        await setGpuAuto(false);
        await setGpuFreqRange(gpuRangeMinFreq, gpuRangeMaxFreq);
        break;
      default:
        console.log(`出现意外的GPUmode = ${gpuMode}`);
        await setGpuFreq(0);
    }
  }

  private static async handleGPUSliderFix(): Promise<void> {
    const gpuSliderFix = Settings.appGPUSliderFix();
    if (gpuSliderFix) {
      console.log("applyGPUSliderFix");
      await fixGpuFreqSlider();
    }
  }

  private static async handleTDPRange(): Promise<void> {
    const enableCustomTDPRange = Settings.appEnableCustomTDPRange();
    const customTDPRangeMax = Settings.appCustomTDPRangeMax();
    const customTDPRangeMin = Settings.appCustomTDPRangeMin();

    if (PluginManager.isPatchSuccess(Patch.TDPPatch)) {
      if (enableCustomTDPRange) {
        await QAMPatch.setTDPRange(customTDPRangeMin, customTDPRangeMax);
      } else {
        await QAMPatch.setTDPRange(
          Backend.data.getTdpMin() !== 0
            ? Backend.data.getTdpMin()
            : DEFAULT_TDP_MIN,
          Backend.data.getTdpMax() !== 0
            ? Backend.data.getTdpMax()
            : DEFAULT_TDP_MAX
        );
      }
    }
  }

  private static handleTDP(): Promise<void> {
    // Concurrent callers must not clear the same limit twice or let an older
    // clear finish after a newer limit write. Read the profile when the turn
    // actually runs, not when the request is queued.
    const write = Backend.tdpWriteQueue.then(async () => {
      if (Settings.ensureEnable()) {
        await Backend.applyCurrentTDP();
      }
    });
    Backend.tdpWriteQueue = write.catch(() => {});
    return write;
  }

  private static async applyCurrentTDP(): Promise<void> {
    const enableCustomTDPRange = Settings.appEnableCustomTDPRange();
    const customTDPRangeMax = Settings.appCustomTDPRangeMax();
    const customTDPRangeMin = Settings.appCustomTDPRangeMin();
    const tdp = Settings.appTDP();
    const tdpEnable = Settings.appTDPEnable();
    const systemTdpMin =
      Backend.data.getTdpMin() !== 0 ? Backend.data.getTdpMin() : DEFAULT_TDP_MIN;
    const systemTdpMax =
      Backend.data.getTdpMax() !== 0 ? Backend.data.getTdpMax() : DEFAULT_TDP_MAX;
    const _tdp = enableCustomTDPRange
      ? Math.min(customTDPRangeMax, Math.max(customTDPRangeMin, tdp))
      : Math.min(systemTdpMax, Math.max(systemTdpMin, tdp));

    Logger.info(`handleTDP: ${Settings.appTDPEnable()}`);
    Logger.info(`tdpEnable = ${tdpEnable}, lastTDPEnable = ${Backend.lastTDPEnable}`);

    const enableNativeTDPSlider = Settings.appEnableNativeTDPSlider();
    if (enableNativeTDPSlider) {
      Logger.info(`启用原生 TDP 滑块, 跳过 TDP 设置`);
      return;
    }

    if (!tdpEnable) {
      // Keep Steam QAM in sync so it does not re-apply the previous cap on
      // game launch / state changes after the plugin limit is turned off.
      QAMPatch.syncTDP(undefined, false);
      // Unlock on disable, retrying only while the previous clear failed.
      // Once off, do not keep writing max TDP and fight other TDP tools.
      if (tdpEnable !== Backend.lastTDPEnable) {
        Logger.info(`tdpEnable is false, applyTDPUnlimited`);
        if (!(await setCpuTDPUnlimited())) {
          Logger.warn("TDP limit clear failed; retry on the next settings apply");
          return;
        }
      }
      Backend.lastTDPEnable = tdpEnable;
      return;
    }

    QAMPatch.syncTDP(_tdp, true);
    Logger.info(`applyTDP: ${_tdp}`);
    await setCpuTDP(_tdp);
    Backend.lastTDPEnable = tdpEnable;

  }

  private static async handleFanControl(): Promise<void> {
    if (!FanControl.fanIsEnable) {
      return;
    }

    if (!Settings.appFanControlEnabled()) {
      return;
    }

    const fanSettings = Settings.appFanSettings();
    const fanProfileNames = Settings.appFanSettingNameList();
    Logger.info(`[FanDebug] handleFanControl: fanCount=${fanSettings.length}, profiles=${JSON.stringify(fanProfileNames)}`);

    for (let index = 0; index < fanSettings.length; index++) {
      const fanSetting = Settings.appFanSettings()?.[index];
      if (!fanSetting) {
        Logger.info(`[FanDebug] fan[${index}] no config -> auto`);
        await setFanAuto(index, true);
        continue;
      }

      const fanMode = fanSetting.fanMode;
      const fanRPMPercent = FanControl.fanInfo[index].setPoint.fanRPMpercent;
      const fanWriteMode = Backend.data.getFanPwmMode(index);

      switch (fanMode) {
        case FANMODE.FIX:
        case FANMODE.CURVE:
          if (fanWriteMode != FAN_PWM_MODE.MULTI_DIFF) {
            if (!fanRPMPercent) {
              Logger.info(`[FanDebug] fan[${index}] skip: rpmPercent falsy (${fanRPMPercent})`);
              continue;
            }
            Logger.info(`[FanDebug] fan[${index}] ${fanMode} -> setPercent(${fanRPMPercent})`);
            await setFanAuto(index, false);
            await setFanPercent(index, fanRPMPercent);
          } else {
            const tempList = fanSetting?.curvePoints?.map((point) => point?.temperature ?? 0) ?? [];
            const pwmList = fanSetting?.curvePoints?.map((point) => point?.fanRPMpercent ?? 0) ?? [];
            Logger.info(`[FanDebug] fan[${index}] ${fanMode} MULTI_DIFF -> setCurve(${tempList.length} points)`);
            await setFanCurve(index, tempList, pwmList);
          }
          break;
        case FANMODE.AUTO:
          Logger.info(`[FanDebug] fan[${index}] auto`);
          await setFanAuto(index, true);
          break;
        default:
          Logger.info(`[FanDebug] fan[${index}] unknown mode=${fanMode} -> auto`);
          await setFanAuto(index, true);
      }
    }
  }

  private static async handleChargeLimit() {
    const chargeLimit = Settings.appChargeLimit();
    const bypassCharge = Settings.appBypassCharge();
    const supportsChargeLimit = Backend.data.getSupportsChargeLimit();
    const supportsBypassCharge = Backend.data.getSupportsBypassCharge();
    const enableChargeLimit = Settings.appEnableChargeLimit();
    const supportsResetChargeLimit = Backend.data.getSupportsResetChargeLimit();
    // const softwareChargeLimit = Backend.data.isSupportSoftwareChargeLimit();

    if (supportsResetChargeLimit && !enableChargeLimit) {
      console.log(`重置电池充电限制`);
      await resetChargeLimit();
      return;
    }

    console.log(`电池充电限制 = ${chargeLimit}, 旁路供电 = ${bypassCharge}`);
    if (bypassCharge) {
      if (supportsBypassCharge) {
        console.log(`手动开启旁路供电`);
        await setBypassCharge(bypassCharge);
      }
    } else if (supportsChargeLimit) {
      console.log(`关闭旁路供电, 但设置了电池充电限制 = ${chargeLimit}`);
      await setChargeLimit(chargeLimit);
    } else {
      if (supportsBypassCharge) {
        console.log(`手动关闭旁路供电`);
        await setBypassCharge(false);
      }
    }
  }

  private static async handleCPUFreqControl(): Promise<void> {
    const enable = Settings.appCpuFreqControlEnable();

    if (enable) {
      // 开关打开时，应用保存的频率配置
      const freqConfig = Settings.getCpuCoreFreqConfig();
      if (Object.keys(freqConfig).length > 0) {
        await setCpuFreqByCoreType(freqConfig);
      }
    } else {
      // 开关关闭时，恢复硬件默认频率（设置为0表示无限制）
      const coreInfo = Backend.data.getCpuCoreInfo();
      const resetConfig: Record<string, number> = {};
      Object.keys(coreInfo.core_types).forEach(coreType => {
        resetConfig[coreType] = 0; // 0表示恢复硬件默认
      });
      await setCpuFreqByCoreType(resetConfig);
    }
  }

  private static async handleRyzenadjUndervolt(): Promise<void> {
    const enable = Settings.appEnableRyzenadjUndervolt();
    const value = Settings.appRyzenadjUndervoltValue();
    Logger.info(`handleRyzenadjUndervolt: enable=${enable}, value=${value}`);
    await setRyzenadjUndervolt(enable, value);
  }

  private static settingsHandlers: Map<APPLYTYPE, () => Promise<void>> =
    new Map([
      [APPLYTYPE.SET_CPUCORE, Backend.handleCPUNum],
      [APPLYTYPE.SET_CPUBOOST, Backend.handleCPUBoost],
      [APPLYTYPE.SET_CPU_GOVERNOR, Backend.handleCPUGovernor],
      [APPLYTYPE.SET_CPU_MAX_PERF, Backend.handleCpuMaxPerfPct],
      [APPLYTYPE.SET_EPP, Backend.handleEPP],
      [APPLYTYPE.SET_CPU_SCHED_EXT, Backend.handleSchedExtScheduler],
      [APPLYTYPE.SET_CPU_FREQ_CONTROL, Backend.handleCPUFreqControl],
      [APPLYTYPE.SET_CPU_RYZENADJ_UNDERVOLT, Backend.handleRyzenadjUndervolt],
      [APPLYTYPE.SET_GPUMODE, Backend.handleGPUMode],
      [APPLYTYPE.SET_GPUSLIDERFIX, Backend.handleGPUSliderFix],
      [APPLYTYPE.SET_TDP, Backend.handleTDP],
      [APPLYTYPE.SET_FANRPM, Backend.handleFanControl],
      [APPLYTYPE.SET_POWER_BATTERY, Backend.handleChargeLimit],
      [APPLYTYPE.SET_FAN_ALL, Backend.handleFanControl],
      [APPLYTYPE.SET_FANMODE, Backend.handleFanControl],
      [APPLYTYPE.SET_CPU_CORE_SELECTION, Backend.handleCoreSelection],
    ]);

  public static resetFanSettings = () => {
    FanControl.fanInfo.forEach((_value, index) => {
      setFanAuto(index, true);
    });
  };

  public static resetSettings = () => {
    console.log("重置所有设置");
    Logger.info(`Backend.data = ${JSON.stringify(Backend.data)}`);
    setSmt(true);
    if (Backend.data && Backend.data.hasCpuMaxNum()) {
      setCpuOnline(Backend.data!.getCpuMaxNum());
    }
    setCpuBoost(true);
    // setCpuTDP(Backend.data.getTdpMax());
    Logger.info("resetSettings: applyTDPUnlimited");
    setCpuTDPUnlimited();
    setGpuFreq(0);
    FanControl.fanInfo.forEach((_value, index) => {
      setFanAuto(index, true);
    });
  };

  // set_settings
  public static async setSettings(settingsData: SettingsData) {
    const obj = serializer.serializeObject(settingsData);
    await setSettings(obj);
  }

  // get_settings
  public static async getSettings(): Promise<SettingsData> {
    try {
      const res = (await getSettings()) as string;
      return (
        serializer.deserializeObject(res, SettingsData) ?? new SettingsData()
      );
    } catch (error) {
      Logger.error(`getSettings error: ${error}`);
      return new SettingsData();
    }
  }
}