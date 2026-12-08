import { matchScore } from "@/wab/client/components/mentions/mention-query";

import { mkMentionRaw } from "@/wab/client/components/mentions/mention-parse";
import {
  makeVariantComboName,
  mentionableCombinations,
} from "@/wab/client/studio-ctx/ui/studio-ui-resources";
import { displayTokenValue } from "@/wab/client/components/sidebar-tabs/DataBinding/data-token-suggestions";
import { dataTypes, getDataTokenType } from "@/wab/commons/DataToken";
import { resolveToken } from "@/wab/commons/StyleToken";
import { MIXIN_CAP } from "@/wab/shared/Labels";
import {
  getBaseVariant,
  getVariantGroupName,
  isPrivateStyleVariant,
  isScreenVariant,
  isScreenVariantGroup,
  isStandaloneVariant,
  isStandaloneVariantGroup,
  makeVariantName,
  variantComboKey,
} from "@/wab/shared/Variants";
import { isNonNil } from "@/wab/shared/common";
import {
  allComponentVariants,
  getParamDisplayName,
  isPageComponent,
  isPlasmicComponent,
} from "@/wab/shared/core/components";
import { ImageAssetType } from "@/wab/shared/core/image-asset-type";
import { walkDependencyTree } from "@/wab/shared/core/project-deps";
import {
  siteFinalStyleTokensAllDeps,
  siteFinalStyleTokensAllDepsDict,
} from "@/wab/shared/core/site-style-tokens";
import { isHostLessPackage } from "@/wab/shared/core/sites";
import { getStateDisplayName } from "@/wab/shared/core/states";
import { getSelectableThemesWithLegacyActive } from "@/wab/shared/core/theme-styles";
import {
  flattenTpls,
  getTplNodeLabel,
  getTplNodeName,
  getTplType,
  isTplComponent,
  type TplType,
} from "@/wab/shared/core/tpls";
import { getEffectiveVariantSetting } from "@/wab/shared/effective-variant-setting";
import {
  ComponentScopedMentionTag,
  SiteScopedMentionTag,
} from "@/wab/shared/mentions";
import { maybeComputedFn } from "@/wab/shared/mobx-util";
import {
  Component,
  ProjectDependency,
  Site,
  TplNode,
  isKnownPropParam,
} from "@/wab/shared/model/classes";
import { naturalSortByName } from "@/wab/shared/sort";
import { Chroma } from "@/wab/shared/utils/color-utils";
import { lowerCase, partition } from "lodash";

type BaseMentionableResource = {
  uuid: string;
  name: string;
  /** Additional data about the resource */
  detail?: string;
  /** Display name of the imported project this came from; unset for local ones. */
  fromProject?: string;
  preview?: string;
  swatch?: string;
  thumbnail?: string;
  keywords?: string[];
};

type ComponentMentionableResource = BaseMentionableResource & {
  tag: "Component";
  isPage: boolean;
};

type ImageAssetMentionableResource = BaseMentionableResource & {
  tag: "ImageAsset";
  isIcon: boolean;
};

export type TplMentionableResource = BaseMentionableResource & {
  tag: "Tpl";
  /** Narrows the search scope on lookup. */
  componentUuid: string;
  tplType: TplType;
};

export type MentionableResource =
  | ComponentMentionableResource
  | ImageAssetMentionableResource
  | (BaseMentionableResource & {
      tag: Exclude<SiteScopedMentionTag, "Component" | "ImageAsset">;
    })
  | TplMentionableResource
  | (BaseMentionableResource & {
      tag: Exclude<ComponentScopedMentionTag, "Tpl">;
      componentUuid: string;
    });

export interface MentionableResources {
  selection?: {
    component: ComponentMentionableResource;
    elements: TplMentionableResource[];
  };
  searchable: MentionableResource[];
}

/**
 * Composes all resources available for @-mentions
 */
export function mkMentionableResources({
  site,
  focusedComponent,
  selectedTpls,
  getDepName,
}: {
  site: Site;
  focusedComponent: Component | undefined;
  selectedTpls: TplNode[];
  getDepName: (dep: ProjectDependency) => string;
}): MentionableResources {
  const searchable: MentionableResource[] = [];
  if (focusedComponent) {
    searchable.push(...mkComponentScopedResources(focusedComponent, site));
  }
  // Local resources come first: on a tie they should outrank an imported
  // project's resources
  searchable.push(...mkOwnSiteResources(site));
  // Direct deps only, matching what the `read` copilot tool can fetch.
  for (const dep of walkDependencyTree(site, "direct")) {
    searchable.push({
      tag: "ProjectDependency",
      uuid: dep.projectId,
      name: dep.name,
    });
    searchable.push(...mkDepSiteResources(site, dep, getDepName(dep)));
  }
  return {
    selection: mkCanvasSelectionResources(focusedComponent, selectedTpls),
    searchable,
  };
}

function getStyleTokenPreview(
  site: Site,
  uuid: string,
): Pick<BaseMentionableResource, "preview" | "swatch"> {
  const token = siteFinalStyleTokensAllDepsDict(site)[uuid];
  if (!token) {
    return {};
  }
  const { value } = resolveToken(siteFinalStyleTokensAllDeps(site), token);
  if (token.type === "Color" && Chroma.valid(value)) {
    return { swatch: value };
  }
  return value ? { preview: value } : {};
}

function mkComponentScopedResources(
  component: Component,
  site: Site,
): MentionableResource[] {
  const baseVariant = getBaseVariant(component);
  const resources: MentionableResource[] = [];
  const componentUuid = component.uuid;

  const tpls: MentionableResource[] = [];
  for (const tpl of flattenTpls(component.tplTree)) {
    const name = getTplNodeName(tpl);
    if (!name) {
      continue;
    }
    tpls.push({
      tag: "Tpl",
      uuid: tpl.uuid,
      componentUuid,
      name,
      tplType: getTplType(tpl, getEffectiveVariantSetting(tpl, [baseVariant])),
      // For an instance, show which component it is an instance of.
      detail: isTplComponent(tpl) ? tpl.component.name : undefined,
    });
  }
  resources.push(...naturalSortByName(tpls));

  const props = component.params.filter(isKnownPropParam).map((param) => ({
    tag: "PropParam" as const,
    uuid: param.uuid,
    componentUuid,
    name: getParamDisplayName(component, param),
  }));
  resources.push(...naturalSortByName(props));

  const states = component.states
    .filter((state) => state.variableType !== "variant")
    .map((state) => ({
      tag: "StateParam" as const,
      uuid: state.param.uuid,
      componentUuid,
      name: getStateDisplayName(state, "short"),
      detail: state.tplNode
        ? getTplNodeLabel(
            state.tplNode,
            getEffectiveVariantSetting(state.tplNode, [baseVariant]).rsh(),
          )
        : undefined,
    }));
  resources.push(...naturalSortByName(states));

  const queries = component.serverQueries.map((query) => ({
    tag: "ComponentServerQuery" as const,
    uuid: query.uuid,
    componentUuid,
    name: query.name,
  }));
  resources.push(...naturalSortByName(queries));

  const legacyQueries = component.dataQueries.map((query) => ({
    tag: "ComponentDataQuery" as const,
    uuid: query.uuid,
    componentUuid,
    name: query.name,
  }));
  resources.push(...naturalSortByName(legacyQueries));

  const groups = component.variantGroups
    // A standalone group is its one variant, which is listed below.
    .filter((group) => !isStandaloneVariantGroup(group))
    .map((group) => ({
      tag: "ComponentVariantGroup" as const,
      uuid: group.uuid,
      componentUuid,
      name: group.param.variable.name,
    }));
  resources.push(...naturalSortByName(groups));

  const variants = allComponentVariants(component)
    .filter((variant) => !isPrivateStyleVariant(variant))
    .map((variant) => ({
      tag: "Variant" as const,
      uuid: variant.uuid,
      componentUuid,
      name: makeVariantName({ variant, site }),
      // Show the group name as the detail, nothing for standalone groups
      detail: isStandaloneVariant(variant)
        ? undefined
        : getVariantGroupName(variant),
    }));
  resources.push(...naturalSortByName(variants));

  const combinations = mentionableCombinations(site, component).map(
    (combo) => ({
      tag: "Combination" as const,
      uuid: variantComboKey(combo),
      componentUuid,
      name: makeVariantComboName(combo, site),
    }),
  );
  resources.push(...naturalSortByName(combinations));

  return resources;
}

const mkOwnSiteResources = maybeComputedFn((rootSite: Site) =>
  mkSiteScopedResources(rootSite),
);

const mkDepSiteResources = maybeComputedFn(
  (rootSite: Site, dep: ProjectDependency, depName: string) =>
    mkSiteScopedResources(rootSite, dep, depName),
);

function mkSiteScopedResources(
  rootSite: Site,
  dep?: ProjectDependency,
  fromProject?: string,
): ReadonlyArray<MentionableResource> {
  const site = dep?.site ?? rootSite;
  const isImported = dep !== undefined;
  const resources: MentionableResource[] = [];

  // Code components and arena frames aren't things a user would refer to by
  // name in a prompt.
  const [pages, components] = partition<Component>(
    site.components.filter(isPlasmicComponent),
    isPageComponent,
  );
  for (const comp of naturalSortByName(components)) {
    resources.push({
      tag: "Component",
      isPage: false,
      uuid: comp.uuid,
      name: comp.name,
      fromProject,
    });
  }
  if (!isImported) {
    for (const page of naturalSortByName(pages)) {
      resources.push({
        tag: "Component",
        isPage: true,
        uuid: page.uuid,
        name: page.name,
        preview: page.pageMeta?.path,
        keywords: [page.pageMeta?.path].filter(isNonNil),
      });
    }
  }

  const styleTokens =
    isImported && !isHostLessPackage(site)
      ? site.styleTokens.filter((token) => !token.isRegistered)
      : site.styleTokens;
  for (const token of naturalSortByName(styleTokens)) {
    resources.push({
      tag: "StyleToken",
      uuid: token.uuid,
      name: token.name,
      ...getStyleTokenPreview(rootSite, token.uuid),
      keywords: [lowerCase(token.type)],
      fromProject,
    });
  }

  for (const token of naturalSortByName(site.dataTokens)) {
    resources.push({
      tag: "DataToken",
      uuid: token.uuid,
      name: token.name,
      ...(getDataTokenType(token.value) === "code"
        ? { detail: dataTypes.code.label }
        : {
            preview:
              displayTokenValue(token.value).replace(/\r?\n/g, " ") ||
              undefined,
          }),
      fromProject,
    });
  }

  const imageAssets = site.imageAssets.filter((asset) => !!asset.dataUri);
  for (const asset of naturalSortByName(imageAssets)) {
    resources.push({
      tag: "ImageAsset",
      uuid: asset.uuid,
      name: asset.name,
      isIcon: asset.type === ImageAssetType.Icon,
      thumbnail: asset.dataUri ?? undefined,
      fromProject,
    });
  }

  for (const mixin of naturalSortByName(site.mixins)) {
    resources.push({
      tag: "Mixin",
      uuid: mixin.uuid,
      name: mixin.name,
      fromProject,
    });
  }

  const themes = isImported
    ? isHostLessPackage(site)
      ? []
      : [site.activeTheme].filter(isNonNil)
    : getSelectableThemesWithLegacyActive(site)
        .filter((st) => !st.fromProject)
        .map((st) => st.theme);
  for (const theme of themes) {
    resources.push({
      tag: "Theme",
      uuid: theme.defaultStyle.uuid,
      name: isImported ? "Theme" : "This project's theme",
      ...(theme.defaultStyle.uuid ===
        rootSite.activeTheme?.defaultStyle.uuid && {
        detail: "active",
      }),
      fromProject,
    });
  }

  // Of the screen variant groups, only the project's active one is mentionable (stored as `site.activeScreenVariantGroup`)
  const globalVariantGroups = site.globalVariantGroups.filter(
    (group) => !isScreenVariantGroup(group),
  );
  if (!isImported && site.activeScreenVariantGroup) {
    globalVariantGroups.push(site.activeScreenVariantGroup);
  }
  const groups = globalVariantGroups.map((group) => ({
    tag: "GlobalVariantGroup" as const,
    uuid: group.uuid,
    name: group.param.variable.name,
    ...(isScreenVariantGroup(group) && { keywords: ["breakpoint"] }),
    fromProject,
  }));
  resources.push(...naturalSortByName(groups));
  for (const variant of naturalSortByName(
    globalVariantGroups.flatMap((group) => group.variants),
  )) {
    resources.push({
      tag: "GlobalVariant",
      uuid: variant.uuid,
      name: variant.name,
      detail: getVariantGroupName(variant),
      ...(isScreenVariant(variant) && { keywords: ["breakpoint"] }),
      fromProject,
    });
  }

  for (const animation of naturalSortByName(site.animationSequences)) {
    resources.push({
      tag: "AnimationSequence",
      uuid: animation.uuid,
      name: animation.name,
      fromProject,
    });
  }

  return resources;
}

/**
 * The user's current canvas selection as mentionable resources.
 */
function mkCanvasSelectionResources(
  currentComponent: Component | undefined,
  selectedTpls: TplNode[],
): MentionableResources["selection"] {
  if (!currentComponent || !isPlasmicComponent(currentComponent)) {
    return undefined;
  }
  const baseVariant = getBaseVariant(currentComponent);
  return {
    component: {
      tag: "Component",
      isPage: isPageComponent(currentComponent),
      uuid: currentComponent.uuid,
      name: currentComponent.name,
    },
    elements: selectedTpls.map((tpl) => {
      const vs = getEffectiveVariantSetting(tpl, [baseVariant]);
      return {
        tag: "Tpl" as const,
        uuid: tpl.uuid,
        componentUuid: currentComponent.uuid,
        tplType: getTplType(tpl, vs),
        name: getTplNodeLabel(tpl, vs.rsh()),
      };
    }),
  };
}

export function getResourceMatchScore(
  resource: MentionableResource,
  query: string,
): number | undefined {
  return matchScore(
    [
      resource.name,
      resource.detail,
      ...mentionSearchKeywords(resource),
      ...(resource.keywords ?? []),
      resource.fromProject,
    ].filter(isNonNil),
    query,
  );
}

export function getResourceTypeLabel(resource: MentionableResource): string {
  return getResourceTypeNames(resource).label;
}

function mentionSearchKeywords(resource: MentionableResource): string[] {
  const { label, aliases = [] } = getResourceTypeNames(resource);
  return [label.toLowerCase(), ...aliases];
}

function getResourceTypeNames(resource: MentionableResource): {
  label: string;
  aliases?: string[];
} {
  switch (resource.tag) {
    case "Component":
      return { label: resource.isPage ? "Page" : "Component" };
    case "StyleToken":
      return { label: "Token" };
    case "DataToken":
      return { label: "Data token", aliases: ["token"] };
    case "ImageAsset":
      return { label: resource.isIcon ? "Icon" : "Image" };
    case "Mixin":
      return { label: MIXIN_CAP, aliases: ["mixin"] };
    case "Theme":
      return { label: "Theme", aliases: ["default styles"] };
    case "AnimationSequence":
      return { label: "Animation" };
    case "ProjectDependency":
      return { label: "Imported project", aliases: ["dependency"] };
    case "Variant":
      return { label: "Variant" };
    case "GlobalVariant":
      return { label: "Global variant", aliases: ["variant"] };
    case "ComponentVariantGroup":
      return { label: "Variant group" };
    case "GlobalVariantGroup":
      return { label: "Global variant group", aliases: ["variant group"] };
    case "Combination":
      return { label: "Combination", aliases: ["variant"] };
    case "PropParam":
      return { label: "Prop" };
    case "StateParam":
      return { label: "State", aliases: ["variable"] };
    case "ComponentServerQuery":
    case "ComponentDataQuery":
      return { label: "Query", aliases: ["data query"] };
    case "Tpl":
      return { label: "Element" };
  }
}

export function mkResourceMentionRaw(resource: MentionableResource): string {
  return mkMentionRaw(
    "componentUuid" in resource
      ? {
          type: "ComponentScoped",
          tag: resource.tag,
          componentUuid: resource.componentUuid,
          uuid: resource.uuid,
        }
      : { type: "SiteScoped", tag: resource.tag, uuid: resource.uuid },
  );
}
