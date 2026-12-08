import { useFrameCtxMaybe } from "@/wab/client/frame-ctx/frame-ctx";
import type { TopFrameCtx } from "@/wab/client/frame-ctx/top-frame-ctx";
import { useStudioCtxMaybe } from "@/wab/client/studio-ctx/StudioCtx";
import { UiActionType } from "@/wab/client/studio-ctx/ui/UiActionBus";
import {
  ComponentScopedModel,
  ComponentScopedTag,
  ModelUiId,
  SiteScopedModel,
  SiteScopedTag,
  UiId,
  parseModelUiId,
} from "@/wab/client/studio-ctx/ui/studio-ui-ids";
import { getArenaFrameCellsInGrid } from "@/wab/shared/Arenas";
import {
  VariantCombo,
  getBaseVariant,
  makeVariantName,
  variantComboKey,
} from "@/wab/shared/Variants";
import { findNonEmptyCombos } from "@/wab/shared/cached-selectors";
import { isReadonlyArray } from "@/wab/shared/collections";
import {
  ensure,
  maybe,
  spawn,
  switchType,
  unreachable,
} from "@/wab/shared/common";
import {
  allComponentVariants,
  getParamDisplayName,
  tryGetComponentByUuid,
} from "@/wab/shared/core/components";
import { siteDataTokensDirectDeps } from "@/wab/shared/core/site-data-tokens";
import { siteStyleTokensDirectDeps } from "@/wab/shared/core/site-style-tokens";
import {
  allAnimationSequencesDict,
  allGlobalVariantGroups,
  allMixins,
  getDedicatedArena,
  tryGetGlobalVariantByUuid,
  tryGetImageAssetByUuid,
} from "@/wab/shared/core/sites";
import { getStateDisplayName } from "@/wab/shared/core/states";
import { getSelectableThemesWithLegacyActive } from "@/wab/shared/core/theme-styles";
import { getTplNodeLabel, tryGetTplByUuid } from "@/wab/shared/core/tpls";
import { getEffectiveVariantSetting } from "@/wab/shared/effective-variant-setting";
import {
  AnimationSequence,
  Component,
  ComponentDataQuery,
  ComponentServerQuery,
  ComponentVariantGroup,
  DataToken,
  GlobalVariantGroup,
  ImageAsset,
  Mixin,
  Param,
  ProjectDependency,
  Site,
  StyleToken,
  Theme,
  TplNode,
  Variant,
  isKnownStateParam,
} from "@/wab/shared/model/classes";
import * as Comlink from "comlink";
import { uniqBy } from "lodash";
import { reaction } from "mobx";
import * as React from "react";

export interface ResourceApi {
  subscribe(
    uiId: ModelUiId,
    onLabel: (label: string | undefined) => void,
  ): () => void;
  dispatch(uiId: UiId, type: UiActionType): void;
}

export function subscribeResourceLabel(
  site: Site,
  uiId: ModelUiId,
  onLabel: (label: string | undefined) => void,
): () => void {
  return reaction(
    () => resolveResourceLabel(site, uiId),
    // Forward only the label: mobx also passes the previous value and the
    // Reaction itself, which a Comlink-proxied callback cannot clone.
    (label) => onLabel(label),
    { fireImmediately: true },
  );
}

/** Resolves against the studio directly, or over the frame boundary. */
export function useResourceApi(): ResourceApi | undefined {
  const studioCtx = useStudioCtxMaybe();
  const frameCtx = useFrameCtxMaybe<TopFrameCtx>();
  const topFrameCtx =
    frameCtx && "hostFrameApi" in frameCtx ? frameCtx : undefined;
  const hostFrameApi = topFrameCtx?.hostFrameApiReady
    ? topFrameCtx.hostFrameApi
    : undefined;
  return React.useMemo(() => {
    if (studioCtx) {
      return {
        subscribe: (uiId, onLabel) =>
          subscribeResourceLabel(studioCtx.site, uiId, onLabel),
        dispatch: (uiId, type) => studioCtx.uiActionBus.dispatch(uiId, type),
      };
    }
    if (hostFrameApi) {
      return {
        subscribe: (uiId, onLabel) => {
          const proxied = Comlink.proxy(onLabel);
          const subscribed = hostFrameApi
            .subscribeResource(uiId, proxied)
            .catch((e) => {
              console.error(e);
              proxied[Comlink.releaseProxy]();
            });
          return () =>
            spawn(
              subscribed.then((unsubscribe) => {
                unsubscribe?.();
                unsubscribe?.[Comlink.releaseProxy]();
              }),
            );
        },
        dispatch: (uiId, type) =>
          spawn(hostFrameApi.dispatchUiAction(uiId, type)),
      };
    }
    return undefined;
  }, [studioCtx, hostFrameApi]);
}

interface ResolvedResource {
  resource: SiteScopedModel | ComponentScopedModel;
  owner?: Component;
}

export function resolveResource(
  site: Site,
  uiId: ModelUiId,
): ResolvedResource | undefined {
  const parsed = parseModelUiId(uiId);
  if (!parsed) {
    return undefined;
  }
  switch (parsed.type) {
    case "SiteScoped":
      return maybe(
        findSiteScoped(site, parsed.tag, parsed.uuid),
        (resource) => ({ resource }),
      );
    case "ComponentScoped": {
      const owner = tryGetComponentByUuid(site, parsed.componentUuid, {
        includeDeps: "direct",
      });
      return (
        owner &&
        maybe(
          findComponentScoped(site, owner, parsed.tag, parsed.uuid),
          (resource) => ({
            resource,
            owner,
          }),
        )
      );
    }
  }
}

export function mentionableCombinations(
  site: Site,
  component: Component,
): VariantCombo[] {
  const arena = getDedicatedArena(site, component);
  return uniqBy(
    [
      ...findNonEmptyCombos(component),
      // For combos that have a frame but no vsettings
      ...(arena
        ? getArenaFrameCellsInGrid(arena.customMatrix)
            .map((cell) => cell.cellKey)
            .filter(
              (key): key is Variant[] => Array.isArray(key) && key.length > 1,
            )
        : []),
    ],
    variantComboKey,
  );
}

function baseRsh(owner: Component | undefined, tpl: TplNode) {
  const baseVariant = getBaseVariant(
    ensure(owner, "a Tpl is always component-scoped"),
  );
  return getEffectiveVariantSetting(tpl, [baseVariant]).rsh();
}

export function makeVariantComboName(combo: VariantCombo, site: Site) {
  return combo.map((variant) => makeVariantName({ variant, site })).join(" + ");
}

export function resolveResourceLabel(
  site: Site,
  uiId: ModelUiId,
): string | undefined {
  return maybe(resolveResource(site, uiId), ({ resource, owner }) => {
    if (isReadonlyArray(resource)) {
      return makeVariantComboName(resource, site);
    }
    return switchType(resource)
      .when(
        [
          Component,
          StyleToken,
          DataToken,
          Mixin,
          ImageAsset,
          AnimationSequence,
        ],
        (r) => r.name,
      )
      .when(Theme, (theme) => {
        const dep = site.projectDependencies.find(
          (d) => d.site.activeTheme === theme,
        );
        return dep ? `Theme from ${dep.name}` : "This project's theme";
      })
      .when(ProjectDependency, (dep) => dep.name)
      .when(
        [GlobalVariantGroup, ComponentVariantGroup],
        (group) => group.param.variable.name,
      )
      .when(Variant, (variant) => makeVariantName({ variant, site }))
      .when([ComponentDataQuery, ComponentServerQuery], (q) => q.name)
      .when(Param, (p) => {
        if (!isKnownStateParam(p)) {
          return getParamDisplayName(
            ensure(owner, "a Param is always component-scoped"),
            p,
          );
        }
        const name = getStateDisplayName(p.state, "short");
        const { tplNode } = p.state;
        return tplNode
          ? `${getTplNodeLabel(tplNode, baseRsh(owner, tplNode))}: ${name}`
          : name;
      })
      .when(TplNode, (tpl) => getTplNodeLabel(tpl, baseRsh(owner, tpl)))
      .result();
  });
}

function findSiteScoped(
  site: Site,
  tag: SiteScopedTag,
  uuid: string,
): SiteScopedModel | undefined {
  switch (tag) {
    case "Component":
      return tryGetComponentByUuid(site, uuid, { includeDeps: "direct" });
    case "StyleToken":
      return siteStyleTokensDirectDeps(site).find((t) => t.uuid === uuid);
    case "DataToken":
      return siteDataTokensDirectDeps(site).find((t) => t.uuid === uuid);
    case "Mixin":
      return allMixins(site, { includeDeps: "direct" }).find(
        (m) => m.uuid === uuid,
      );
    case "ImageAsset":
      return tryGetImageAssetByUuid(site, uuid, { includeDeps: "direct" });
    case "Theme":
      // A theme has no uuid of its own; it is keyed by its default style's uuid.
      return getSelectableThemesWithLegacyActive(site).find(
        (st) => st.theme.defaultStyle.uuid === uuid,
      )?.theme;
    case "AnimationSequence":
      return allAnimationSequencesDict(site, { includeDeps: "direct" })[uuid];
    case "GlobalVariantGroup":
      return allGlobalVariantGroups(site, {
        includeDeps: "direct",
        excludeInactiveScreenVariants: true,
      }).find((g) => g.uuid === uuid);
    case "GlobalVariant":
      return tryGetGlobalVariantByUuid(site, uuid, { includeDeps: "direct" });
    case "ProjectDependency":
      return site.projectDependencies.find((dep) => dep.projectId === uuid);
    default:
      return unreachable(tag);
  }
}

function findComponentScoped(
  site: Site,
  owner: Component,
  tag: ComponentScopedTag,
  uuid: string,
): ComponentScopedModel | undefined {
  switch (tag) {
    case "ComponentVariantGroup":
      return owner.variantGroups.find((g) => g.uuid === uuid);
    case "Variant":
      return allComponentVariants(owner).find((v) => v.uuid === uuid);
    case "GlobalVariantGroupParam":
    case "PropParam":
    case "SlotParam":
    case "StateChangeHandlerParam":
    case "StateParam":
      return owner.params.find((p) => p.uuid === uuid);
    case "ComponentDataQuery":
      return owner.dataQueries.find((q) => q.uuid === uuid);
    case "ComponentServerQuery":
      return owner.serverQueries.find((q) => q.uuid === uuid);
    case "Tpl":
      return tryGetTplByUuid(owner, uuid);
    case "Combination":
      return mentionableCombinations(site, owner).find(
        (combo) => variantComboKey(combo) === uuid,
      );
    default:
      return unreachable(tag);
  }
}
