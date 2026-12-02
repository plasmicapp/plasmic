import { isTopFrame } from "@/wab/client/cli-routes";
import { getPlasmicStudioArgs } from "@/wab/client/frame-ctx/plasmic-studio-args";
import { assert } from "@/wab/shared/common";
import { dbg } from "@/wab/shared/dbg";
import {
  DEVFLAGS,
  DevFlagsType,
  applyDevFlagOverrides,
  isBooleanDevFlag,
} from "@/wab/shared/devflags";
import { ExperimentKey, getVisibleExperiments } from "@/wab/shared/experiments";
import { isPlainObject, pick } from "lodash";

// Studio redirects can strip experiment links before the menu opens.
let startupBooleans: Partial<Record<ExperimentKey, boolean>> = {};

function experimentKeys(config: DevFlagsType) {
  return new Set<string>(
    getVisibleExperiments(config.experiments, true).map((e) => e.key),
  );
}

export function getUrlDevFlagOverrides(
  keys = experimentKeys(DEVFLAGS),
): Partial<DevFlagsType> {
  const params = isTopFrame()
    ? new URLSearchParams(location.search)
    : new URLSearchParams(`?${getPlasmicStudioArgs().appConfigOverrides}`);
  const flags: Record<string, unknown> = pick(startupBooleans, [...keys]);
  for (const key of Object.keys(DEVFLAGS)) {
    const v = params.get(key);
    if (
      v !== null &&
      v !== "" &&
      (!keys.has(key) || v === "true" || v === "false")
    ) {
      flags[key] = parseDevFlagParam(v);
    }
  }
  return flags as Partial<DevFlagsType>;
}

function parseDevFlagParam(v: string): unknown {
  if (v === "true") {
    return true;
  }
  if (v === "false") {
    return false;
  }
  // Preserve strings like "01".
  return String(Number(v)) === v ? Number(v) : v;
}

// All project hosts inherit experiment preferences from the top frame.
export function getStoredDevFlagOverrides(
  keys = Object.keys(DEVFLAGS),
  experiments = experimentKeys(DEVFLAGS),
): Partial<DevFlagsType> {
  const topFrame = isTopFrame();
  const flags: Record<string, unknown> = {};
  for (const key of keys) {
    if (!topFrame && experiments.has(key)) {
      continue;
    }
    const stored = getStoredDevFlag(key);
    const v = typeof stored === "string" ? parseDevFlagParam(stored) : stored;
    if (
      v != null &&
      v !== "" &&
      (!experiments.has(key) || typeof v === "boolean")
    ) {
      flags[key] = v;
    }
  }
  return flags as Partial<DevFlagsType>;
}

export function getClientDevFlagOverrides(
  config = DEVFLAGS,
): Partial<DevFlagsType> {
  const experiments = experimentKeys(config);
  const urlFlags = getUrlDevFlagOverrides(experiments);
  const flags: Partial<DevFlagsType> = {
    ...getStoredDevFlagOverrides(undefined, experiments),
    ...urlFlags,
  };

  delete flags.experiments;

  if (flags.demo && urlFlags.autoSave !== true) {
    flags.autoSave = false;
  }

  if (
    flags.noObserve &&
    typeof window !== "undefined" &&
    !window.location.href.includes("/preview-full")
  ) {
    console.warn(`Can only use noObserve=true for full preview!`);
    flags.noObserve = false;
  }

  return flags;
}

function getFlagStorageKey(key: string) {
  return `plasmic.devFlag.${key}`;
}

function getLegacyFlagStorageKey(key: string) {
  return `devFlag.${key}`;
}

function getStoredDevFlag(key: string): unknown {
  try {
    const storedValue =
      globalThis.localStorage?.getItem(getFlagStorageKey(key)) ?? null;
    return storedValue !== null ? JSON.parse(storedValue) : undefined;
  } catch (err) {
    if (err instanceof SyntaxError || err?.name === "SecurityError") {
      return undefined;
    }
    throw err;
  }
}

/** Stores `value`, or removes the stored value if `value` is undefined. */
export function setStoredDevFlag(key: string, value: unknown) {
  const storageKey = getFlagStorageKey(key);
  if (value === undefined) {
    globalThis.localStorage.removeItem(storageKey);
  } else {
    globalThis.localStorage.setItem(storageKey, JSON.stringify(value));
  }
}

dbg.devFlags = {} as any;

export function initClientFlags(flags: DevFlagsType): DevFlagsType {
  if (!Object.getOwnPropertyDescriptor(dbg, "devFlagsSnapshot")) {
    Object.defineProperty(dbg, "devFlagsSnapshot", {
      get() {
        return flags;
      },
    });
  }

  const topFrame = isTopFrame();
  if (topFrame) {
    startupBooleans = {};
    const params = new URLSearchParams(location.search);
    for (const key of params.keys()) {
      const v = params.get(key);
      if (isBooleanDevFlag(key) && (v === "true" || v === "false")) {
        startupBooleans[key] = v === "true";
      }
    }
  }
  const overrides = getClientDevFlagOverrides();

  Object.entries(flags).forEach(([key, value]) => {
    // Cleanup (legacy) stored flags from localStorage
    // to avoid exceeding quota
    try {
      globalThis.localStorage.removeItem(getLegacyFlagStorageKey(key));
    } catch {
      // ignore
    }

    const canBeSet =
      typeof value === "boolean" ||
      typeof value === "string" ||
      typeof value === "number" ||
      isPlainObject(value) ||
      Array.isArray(value);

    Object.defineProperty(dbg.devFlags, key, {
      get() {
        return flags[key];
      },
      set(newValue: any) {
        assert(canBeSet, `The flag "${key}" can't be set`);
        flags[key] = newValue;
        if (topFrame || !experimentKeys(flags).has(key)) {
          try {
            setStoredDevFlag(key, newValue);
          } catch (err) {
            console.error(`Failed to store devFlag: ${key}`, err);
          }
        } else {
          console.warn(
            `devFlag "${key}" is set for this session only. To keep it, set it in the top frame console.`,
          );
        }
      },
    });

    flags[key] = overrides[key] ?? value;
  });

  applyDevFlagOverrides(flags);

  return flags;
}
