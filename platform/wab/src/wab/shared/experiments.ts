import { DevFlagsType, isBooleanDevFlag } from "@/wab/shared/devflags";

export interface ExperimentDefinition {
  key: string;
  name: string;
  description: string;
  audience: "everyone" | "admin";
}

export type ExperimentKey = {
  [K in keyof DevFlagsType]-?: DevFlagsType[K] extends boolean ? K : never;
}[keyof DevFlagsType];

export type Experiment = ExperimentDefinition & { key: ExperimentKey };

export function getVisibleExperiments(
  experiments: ExperimentDefinition[] | undefined,
  isAdmin: boolean,
): Experiment[] {
  if (!Array.isArray(experiments)) {
    return [];
  }
  return experiments.filter(
    (e): e is Experiment =>
      e &&
      isBooleanDevFlag(e.key) &&
      typeof e.name === "string" &&
      typeof e.description === "string" &&
      (e.audience === "everyone" || (isAdmin && e.audience === "admin")),
  );
}
