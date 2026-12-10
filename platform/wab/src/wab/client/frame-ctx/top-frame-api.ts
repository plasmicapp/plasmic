import { Api } from "@/wab/client/api";
import { MergeModalContext } from "@/wab/client/components/TopFrame/TopFrameChrome";
import {
  PromptTeamUpgradeOpts,
  TopBarPromptBillingArgs,
} from "@/wab/client/components/modals/PricingModal";
import type { RemoteFileDragEvent } from "@/wab/client/file-drag/file-drag-monitor";
import { HostFrameApi } from "@/wab/client/frame-ctx/host-frame-api";
import { TopFrameTourState } from "@/wab/client/tours/tutorials/TutorialTours";
import {
  ApiBranch,
  ApiTeam,
  ApiTeamSubscription,
  CopilotChatOpenOpts,
} from "@/wab/shared/ApiSchema";
import { DataSourceType } from "@/wab/shared/data-sources-meta/data-source-registry";
import { ExperimentKey } from "@/wab/shared/experiments";
import { LocalizationConfig } from "@/wab/shared/localization";
import { Listener } from "history";

/**
 * API the TopFrame exposes to HostFrame.
 *
 * The TopFrameFullApi type only be used by HostFrameCtx to call exposeHostFrameApi.
 * For normal app use cases, use Api or TopFrameApi types.
 */
export type TopFrameFullApi = {
  exposeHostFrameApi(hostFrameApi: HostFrameApi): void;
  toJSON(): string;
} & Api &
  TopFrameApi;

export interface TopFrameApi {
  pushLocation(path?: string, query?: string, hash?: string): void;
  replaceLocation(path?: string, query?: string, hash?: string): void;
  registerLocationListener(listener: Listener): () => void;

  setPrimitiveValues(vals: {
    noComponents: boolean;
    revisionNum: number;
    isLocalizationEnabled: boolean;
    defaultPageRoleId: string | null | undefined;
    localizationScheme: LocalizationConfig | undefined;
  }): Promise<void>;

  // The object states we send separately because, whenever setting them, the
  // component will re-render (because it will be a new object instance) even if
  // the value hasn't changed.
  setLatestPublishedVersionData(
    data: { revisionId: string; version: string } | undefined,
  ): Promise<void>;
  setSubjectComponentInfo(
    info:
      | {
          pathOrComponent: string;
          componentName: string;
        }
      | undefined,
  ): Promise<void>;
  setActivatedBranch(branch: ApiBranch | undefined): Promise<void>;
  setTeamSubscription(subscription: ApiTeamSubscription | null): Promise<void>;

  pickDataSource(opts: {
    sourceType?: DataSourceType;
    existingSourceId: string | undefined;
    readOpsOnly?: boolean;
  }): Promise<{ sourceId: string } | undefined | "CANCELED">;

  getCurrentTeam(): Promise<ApiTeam | undefined>;
  canEditProjectUiConfig(): Promise<boolean>;

  promptBilling(opts: PromptTeamUpgradeOpts): Promise<void>;

  setDocumentTitle(val: string): Promise<void>;
  setShowPublishModal(val: boolean): Promise<void>;
  setKeepPublishModalOpen(val: boolean): Promise<void>;
  setMergeModalContext(val: MergeModalContext | undefined): Promise<void>;
  setShowShareModal(val: boolean): Promise<void>;
  setShowCodeModal(val: boolean): Promise<void>;
  setShowProjectNameModal(val: boolean): Promise<void>;
  setShowCloneProjectModal(val: boolean): Promise<void>;
  setShowHostModal(val: boolean): Promise<void>;
  setShowLocalizationModal(val: boolean): Promise<void>;
  setShowUiConfigModal(val: boolean): Promise<void>;
  showRegenerateSecretTokenModal(): Promise<void>;
  setShowUpsellForm(val: TopBarPromptBillingArgs | undefined): Promise<void>;
  setShowAppAuthModal(val: boolean): Promise<void>;
  setStudioModalOpen(val: boolean): Promise<void>;
  setOnboardingTour(val: TopFrameTourState): Promise<void>;
  toggleAdminMode(val: boolean): Promise<void>;
  getExperimentOverrides(): Promise<ExperimentOverrides>;
  /** Stores a value for the experiment, or removes it if `value` is null. */
  setExperimentOverride(
    key: ExperimentKey,
    value: boolean | null,
  ): Promise<void>;
  applyExperiments(): Promise<void>;
  toggleCopilotChat(): Promise<void>;
  openCopilotChat(opts: CopilotChatOpenOpts): Promise<void>;
  onFileDragEventInHost(event: RemoteFileDragEvent): Promise<void>;
}

export type ExperimentOverrides = Partial<
  Record<
    ExperimentKey,
    {
      /** Value without client overrides. */
      base: boolean;
      url: boolean | undefined;
      stored: boolean | undefined;
    }
  >
>;

export type TopFrameApiArgs<Method extends keyof TopFrameApi> = Parameters<
  TopFrameApi[Method]
>[0];
export type TopFrameApiReturnType<Method extends keyof TopFrameApi> =
  ReturnType<TopFrameApi[Method]>;
export type TopFrameApiResolveType<Method extends keyof TopFrameApi> = (
  result: Awaited<ReturnType<TopFrameApi[Method]>>,
) => void;
