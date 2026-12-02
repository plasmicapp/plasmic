import { showError } from "@/wab/client/ErrorNotifications";
import { ExperimentOverrides } from "@/wab/client/frame-ctx/top-frame-api";
import { analytics } from "@/wab/client/observability";
import { StudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import { ensure } from "@/wab/shared/common";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { Experiment, ExperimentKey } from "@/wab/shared/experiments";
import { pick } from "lodash";
import { makeAutoObservable, runInAction } from "mobx";

export class ExperimentsState {
  readonly applied: Pick<typeof DEVFLAGS, ExperimentKey>;
  overrides: ExperimentOverrides | undefined = undefined;
  busy = false;

  constructor(
    private readonly studioCtx: StudioCtx,
    readonly experiments: Experiment[],
  ) {
    this.applied = pick(
      DEVFLAGS,
      experiments.map((e) => e.key),
    );
    makeAutoObservable<this, "studioCtx">(this, {
      studioCtx: false,
      applied: false,
      experiments: false,
    });
  }

  private get topFrameApi() {
    return ensure(
      this.studioCtx.appCtx.topFrameApi,
      "Experiments need the top frame API",
    );
  }

  async refresh() {
    try {
      const overrides = await this.topFrameApi.getExperimentOverrides();
      runInAction(() => (this.overrides = overrides));
    } catch (error) {
      runInAction(() => (this.overrides = undefined));
      showError(error, { title: "Could not load experiment preferences" });
    }
  }

  desired(key: ExperimentKey): boolean {
    const o = this.overrides?.[key];
    return o ? (o.url ?? o.stored ?? o.base) : this.applied[key];
  }

  isSetByUrl(key: ExperimentKey) {
    return this.overrides?.[key]?.url !== undefined;
  }

  get onCount() {
    return this.experiments.filter((e) => this.desired(e.key)).length;
  }

  get pendingKeys() {
    return this.experiments
      .filter((e) => this.desired(e.key) !== this.applied[e.key])
      .map((e) => e.key);
  }

  get storedKeys() {
    return this.experiments
      .map((e) => e.key)
      .filter((key) => this.overrides?.[key]?.stored !== undefined);
  }

  async toggle(key: ExperimentKey) {
    const o = this.overrides?.[key];
    if (!o || o.url !== undefined || this.busy) {
      return;
    }
    const enabled = !this.desired(key);
    // Toggling back follows future changes to the default.
    const stored = enabled === o.base ? null : enabled;
    analytics().track("experiment-toggle", { key, enabled });
    await this.store([key], stored);
  }

  async reset() {
    const keys = this.storedKeys;
    if (this.busy || !keys.length) {
      return;
    }
    analytics().track("experiment-reset", { keys });
    await this.store(keys, null);
  }

  private async store(keys: ExperimentKey[], value: boolean | null) {
    this.busy = true;
    try {
      await Promise.all(
        keys.map((key) => this.topFrameApi.setExperimentOverride(key, value)),
      );
    } catch (error) {
      showError(error, { title: "Could not store experiment preferences" });
    }
    try {
      await this.refresh();
    } finally {
      runInAction(() => (this.busy = false));
    }
  }

  async apply() {
    // rc-menu can still send Enter to a disabled item.
    if (this.busy || !this.pendingKeys.length) {
      return;
    }
    this.busy = true;
    try {
      if (this.studioCtx.needsSaving()) {
        await this.studioCtx.save();
      }
      if (this.studioCtx.hasUnsavedChanges()) {
        showError(new Error("Could not save the project"), {
          title: "Could not reload Studio",
          description: "Save your changes, then try again.",
        });
        return;
      }
      analytics().track("experiment-apply", { keys: this.pendingKeys });
      await this.topFrameApi.applyExperiments();
    } catch (error) {
      showError(error, { title: "Could not reload Studio" });
    } finally {
      runInAction(() => (this.busy = false));
    }
  }
}
