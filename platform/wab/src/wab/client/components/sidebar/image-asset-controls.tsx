import ListItem from "@/wab/client/components/ListItem";
import { MenuBuilder } from "@/wab/client/components/menu-builder";
import { FindReferencesModal } from "@/wab/client/components/sidebar/FindReferencesModal";
import { ImageAssetDescription } from "@/wab/client/components/sidebar/ImageAssetDescription";
import MultiAssetsActions, {
  useMultiAssetsActions,
} from "@/wab/client/components/sidebar/MultiAssetsActions";
import { SidebarModal } from "@/wab/client/components/sidebar/SidebarModal";
import {
  ItemOrGroup,
  VirtualGroupedList,
  VirtualGroupedListHandle,
} from "@/wab/client/components/sidebar/VirtualGroupedList";
import { useDepFilterButton } from "@/wab/client/components/sidebar/left-panel-utils";
import { DraggableInsertable } from "@/wab/client/components/studio/add-drawer/DraggableInsertable";
import {
  ImagePaster,
  ImagePreview,
  ImageUploader,
} from "@/wab/client/components/style-controls/ImageSelector";
import { Matcher } from "@/wab/client/components/view-common";
import Checkbox from "@/wab/client/components/widgets/Checkbox";
import {
  LeftIconsSectionTooltip,
  LeftImagesSectionTooltip,
} from "@/wab/client/components/widgets/DetailedTooltips";
import { Icon } from "@/wab/client/components/widgets/Icon";
import { SimpleTextbox } from "@/wab/client/components/widgets/SimpleTextbox";
import { AddItemType } from "@/wab/client/definitions/insertables";
import {
  ResizableImage,
  downloadImageAsset,
  maybeUploadImage,
} from "@/wab/client/dom-utils";
import ImageBlockIcon from "@/wab/client/plasmic/plasmic_kit/PlasmicIcon__ImageBlock";
import PlasmicLeftImagesPanel from "@/wab/client/plasmic/plasmic_kit/PlasmicLeftImagesPanel";
import { StudioCtx, useStudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import {
  UiActionsOverlay,
  useModelUiActionHandler,
} from "@/wab/client/studio-ctx/ui/studio-ui-actions";
import { mkSiteScopedUiId } from "@/wab/client/studio-ctx/ui/studio-ui-ids";
import { ViewCtx } from "@/wab/client/studio-ctx/view-ctx";
import { ImageAssetType } from "@/wab/shared/core/image-asset-type";
import {
  IMAGE_SEARCH,
  extractImageAssetUsages,
  getDescribableImageUrl,
} from "@/wab/shared/core/image-assets";
import {
  isHostLessPackage,
  tryGetImageAssetByUuid,
} from "@/wab/shared/core/sites";
import { ImageAsset, ProjectDependency } from "@/wab/shared/model/classes";
import { getSearchHits } from "@/wab/shared/search";
import { naturalSort } from "@/wab/shared/sort";
import { canRead, canWrite } from "@/wab/shared/ui-config-utils";
import { Menu, Tooltip } from "antd";
import { observer } from "mobx-react";
import { ok } from "neverthrow";
import React from "react";
import { DraggableProvidedDragHandleProps } from "react-beautiful-dnd";

type ImageAssetTypeExpanded = {
  [ImageAssetType.Icon]: boolean;
  [ImageAssetType.Picture]: boolean;
};

export const ImageAssetsPanel = observer(function ImageAssetsPanel() {
  const studioCtx = useStudioCtx();
  const [query, setQuery] = React.useState("");
  const { filterDeps, filterProps } = useDepFilterButton({
    studioCtx,
    deps: studioCtx.site.projectDependencies.filter(
      (dep) => dep.site.imageAssets.length > 0,
    ),
  });

  const { canReadIcons, canWriteIcons, canReadImages, canWriteImages } =
    getImageAssetsPermissions(studioCtx);

  // getSearchHits matches each word on its own, so the highlight does too.
  const matcher = new Matcher(query, { anyOrder: true });
  const enableImageDescriptions =
    studioCtx.appCtx.appConfig.enableImageDescriptions;

  const [editAsset, setEditAsset] = React.useState<ImageAsset | undefined>(
    undefined,
  );
  const [autoDescribe, setAutoDescribe] = React.useState(false);

  const [justAdded, setJustAdded] = React.useState<ImageAsset | undefined>(
    undefined,
  );

  const [findReferenceAsset, setFindReferenceAsset] = React.useState<
    ImageAsset | undefined
  >(undefined);

  const [isImageAssetTypeExpanded, setIsImageAssetTypeExpanded] =
    React.useState<ImageAssetTypeExpanded>({
      [ImageAssetType.Icon]: true,
      [ImageAssetType.Picture]: true,
    });

  const listRefs = {
    [ImageAssetType.Icon]: React.useRef<VirtualGroupedListHandle>(null),
    [ImageAssetType.Picture]: React.useRef<VirtualGroupedListHandle>(null),
  };
  const pendingScrollAsset = React.useRef<ImageAsset | undefined>(undefined);
  const scrollToPendingAsset = () => {
    const asset = pendingScrollAsset.current;
    if (asset && listRefs[asset.type].current) {
      pendingScrollAsset.current = undefined;
      listRefs[asset.type].current?.scrollTo(asset.uuid);
    }
  };
  useModelUiActionHandler("ImageAsset", (uuid) => {
    const asset = tryGetImageAssetByUuid(studioCtx.site, uuid, {
      includeDeps: "direct",
    });
    if (!asset) {
      return;
    }
    pendingScrollAsset.current = asset;
    setIsImageAssetTypeExpanded((state) => ({ ...state, [asset.type]: true }));
    scrollToPendingAsset();
  });
  React.useEffect(scrollToPendingAsset, [isImageAssetTypeExpanded]);

  const addAsset = async (type: ImageAssetType) => {
    return studioCtx.changeUnsafe(() => {
      const asset = studioCtx.tplMgr().addImageAsset({
        type,
      });

      setJustAdded(asset);
      setEditAsset(asset);
    });
  };

  const onSelect = (asset: ImageAsset) => {
    setEditAsset(asset);
    setAutoDescribe(false);
  };

  const onDescribe = (asset: ImageAsset) => {
    setEditAsset(asset);
    setAutoDescribe(true);
  };

  const onFindReferences = (asset: ImageAsset) => {
    setFindReferenceAsset(asset);
  };

  const onCollapseStateChange = (type: ImageAssetType) => () => {
    setIsImageAssetTypeExpanded((state) => ({
      ...state,
      [type]: !state[type],
    }));
  };

  const imageAssetsSection = (type: ImageAssetType, editable: boolean) => {
    if (!isImageAssetTypeExpanded[type]) {
      return null;
    }

    const editableAssets = new Set(studioCtx.site.imageAssets);
    const matchedDescriptions = new Map<ImageAsset, string>();

    const makeAssetsItems = (allAssets: ReadonlyArray<ImageAsset>) => {
      const hits = getSearchHits(
        allAssets.filter((asset) => asset.type === type),
        IMAGE_SEARCH,
        {
          terms: query.split(/\s+/),
          in: enableImageDescriptions ? undefined : ["name"],
        },
      );

      for (const hit of hits) {
        if (hit.match?.field === "description") {
          matchedDescriptions.set(hit.item, hit.match.text);
        }
      }

      const assets = hits.map((hit) => hit.item);
      if (
        justAdded?.type === type &&
        allAssets.includes(justAdded) &&
        !assets.includes(justAdded)
      ) {
        assets.push(justAdded);
      }
      return assets.map((asset) => ({
        type: "item" as const,
        item: asset,
        key: asset.uuid,
      }));
    };

    const makeDepsItems = (deps: ProjectDependency[]) => {
      deps = deps.filter(
        (dep) => filterDeps.length === 0 || filterDeps.includes(dep),
      );
      deps = naturalSort(deps, (dep) =>
        studioCtx.projectDependencyManager.getNiceDepName(dep),
      );
      return deps.map((dep) => ({
        type: "group" as const,
        key: dep.uuid,
        group: dep,
        items: makeAssetsItems(dep.site.imageAssets),
        defaultCollapsed: true,
      }));
    };

    const items: ItemOrGroup<ProjectDependency, ImageAsset>[] = [
      ...(filterDeps.length === 0
        ? [...makeAssetsItems(studioCtx.site.imageAssets)]
        : []),
      ...makeDepsItems(
        studioCtx.site.projectDependencies.filter(
          (d) => !isHostLessPackage(d.site),
        ),
      ),
      ...makeDepsItems(
        studioCtx.site.projectDependencies.filter((d) =>
          isHostLessPackage(d.site),
        ),
      ),
    ];

    const selectableAssets = makeAssetsItems(studioCtx.site.imageAssets).map(
      (asset) => asset.key,
    );

    return (
      <MultiAssetsActions
        type="asset"
        selectableAssets={selectableAssets}
        onDelete={async (selected: string[]) => {
          const selectedAssetsIds = new Set(selected);
          const selectedAssets = studioCtx.site.imageAssets.filter((asset) => {
            return selectedAssetsIds.has(asset.uuid);
          });
          const result = await studioCtx
            .siteOps()
            .tryDeleteImageAssets(selectedAssets);
          return result.isOk() && result.value.deletedResources.length > 0;
        }}
      >
        <VirtualGroupedList
          handleRef={listRefs[type]}
          items={items}
          renderItem={(asset) => (
            <ImageAssetControl
              key={asset.uuid}
              studioCtx={studioCtx}
              asset={asset}
              matcher={matcher}
              matchedDescription={matchedDescriptions.get(asset)}
              editable={editable && editableAssets.has(asset)}
              onFindReferences={() => onFindReferences(asset)}
              onDescribe={() => onDescribe(asset)}
              onClick={
                editableAssets.has(asset) ? () => onSelect(asset) : undefined
              }
            />
          )}
          itemHeight={32}
          renderGroupHeader={(dep) =>
            `Imported from "${studioCtx.projectDependencyManager.getNiceDepName(
              dep,
            )}"`
          }
          headerHeight={50}
          hideEmptyGroups
          forceExpandAll={matcher.hasQuery() || filterDeps.length > 0}
        />
      </MultiAssetsActions>
    );
  };

  return (
    <>
      <PlasmicLeftImagesPanel
        compact={studioCtx.site.imageAssets.length >= 5}
        leftSearchPanel={{
          searchboxProps: {
            value: query,
            onChange: (e) => setQuery(e.target.value),
            autoFocus: true,
          },
          filterProps,
        }}
        newIconButton={
          canWriteIcons
            ? { onClick: async () => addAsset(ImageAssetType.Icon) }
            : { render: () => null }
        }
        iconsContent={
          canReadIcons
            ? {
                children: imageAssetsSection(
                  ImageAssetType.Icon,
                  canWriteIcons,
                ),
              }
            : { render: () => null }
        }
        iconInfo={{
          tooltip: canReadIcons && <LeftIconsSectionTooltip />,
        }}
        iconsHeader={
          canReadIcons
            ? {
                isExpanded: isImageAssetTypeExpanded[ImageAssetType.Icon],
                onExpandClick: onCollapseStateChange(ImageAssetType.Icon),
              }
            : { render: () => null }
        }
        newImageButton={
          canWriteImages
            ? { onClick: () => addAsset(ImageAssetType.Picture) }
            : { render: () => null }
        }
        imagesContent={
          canReadImages
            ? {
                children: imageAssetsSection(
                  ImageAssetType.Picture,
                  canWriteImages,
                ),
              }
            : { render: () => null }
        }
        imageInfo={{
          tooltip: canReadImages && <LeftImagesSectionTooltip />,
        }}
        imagesHeader={
          canReadImages
            ? {
                isExpanded: isImageAssetTypeExpanded[ImageAssetType.Picture],
                onExpandClick: onCollapseStateChange(ImageAssetType.Picture),
              }
            : { render: () => null }
        }
      />

      {editAsset && (
        <ImageAssetSidebarPopup
          studioCtx={studioCtx}
          asset={editAsset}
          editable={editAsset.type === "icon" ? canWriteIcons : canWriteImages}
          onClose={() => {
            setEditAsset(undefined);
            setAutoDescribe(false);
            setJustAdded(undefined);
          }}
          autoFocusTitle={!autoDescribe}
          autoDescribe={autoDescribe}
        />
      )}

      {findReferenceAsset && (
        <FindReferencesModal
          studioCtx={studioCtx}
          displayName={findReferenceAsset.name}
          icon={
            <Icon
              icon={ImageBlockIcon}
              className="mixin-fg custom-svg-icon--lg monochrome-exempt"
            />
          }
          usageSummary={
            extractImageAssetUsages(studioCtx.site, findReferenceAsset)[1]
          }
          onClose={() => {
            setFindReferenceAsset(undefined);
          }}
        />
      )}
    </>
  );
});

const ImageAssetControl = observer(function ImageAssetControl(props: {
  studioCtx: StudioCtx;
  asset: ImageAsset;
  matcher: Matcher;
  matchedDescription?: string;
  editable: boolean;
  isDragging?: boolean;
  dragHandleProps?: DraggableProvidedDragHandleProps;
  onFindReferences: () => void;
  onDescribe: () => void;
  onClick?: () => void;
}) {
  const {
    studioCtx,
    asset,
    matcher,
    matchedDescription,
    editable,
    isDragging,
    dragHandleProps,
    onFindReferences,
    onDescribe,
    onClick,
  } = props;

  const multiAssetsActions = useMultiAssetsActions();
  const enableImageDescriptions =
    studioCtx.appCtx.appConfig.enableImageDescriptions;

  const renderMenu = () => {
    const builder = new MenuBuilder();
    builder.genSection(undefined, (push) => {
      push(
        <Menu.Item key="references" onClick={onFindReferences}>
          Find all references
        </Menu.Item>,
      );
      if (asset.dataUri) {
        push(
          <Menu.Item key="download" onClick={() => downloadImageAsset(asset)}>
            Download image
          </Menu.Item>,
        );
      }
      if (editable) {
        if (
          enableImageDescriptions &&
          getDescribableImageUrl(asset) &&
          !asset.description
        ) {
          push(
            <Menu.Item key="describe" onClick={onDescribe}>
              Describe with AI
            </Menu.Item>,
          );
        }
        if (!multiAssetsActions.isSelecting) {
          push(
            <Menu.Item
              key="start-bulk-delete"
              onClick={() =>
                multiAssetsActions.onAssetSelected(asset.uuid, true)
              }
            >
              Start bulk selection
            </Menu.Item>,
          );
          push(
            <Menu.Item
              key="delete"
              onClick={() => studioCtx.siteOps().tryDeleteImageAssets([asset])}
            >
              Delete
            </Menu.Item>,
          );
        }
      }
    });
    return builder.build({
      onMenuClick: (e) => e.domEvent.stopPropagation(),
      menuName: "image-asset-item-menu",
    });
  };
  const size =
    asset.type === ImageAssetType.Picture && !!asset.width && !!asset.height
      ? `${Math.round(asset.width)} × ${Math.round(asset.height)}`
      : undefined;

  const isSelected = multiAssetsActions.isAssetSelected(asset.uuid);
  const onToggle = () => {
    multiAssetsActions.onAssetSelected(asset.uuid, !isSelected);
  };

  return (
    <DraggableInsertable
      sc={studioCtx}
      spec={{
        key: asset.uuid,
        label: asset.name,
        factory: (vc: ViewCtx) => {
          return vc.variantTplMgr().mkTplImage({ asset });
        },
        icon: <Icon icon={ImageBlockIcon} />,
        type: AddItemType.tpl,
      }}
    >
      <Tooltip
        title={enableImageDescriptions ? asset.description : undefined}
        mouseEnterDelay={0.5}
      >
        <ListItem
          isDragging={isDragging}
          isDraggable={editable}
          icon={
            <>
              {multiAssetsActions.isSelecting && (
                <Checkbox isChecked={isSelected}> </Checkbox>
              )}
              <ImagePreview
                uri={asset.dataUri || undefined}
                className="mr-ch"
                style={{
                  width: 28,
                  height: 28,
                }}
              />
            </>
          }
          dragHandleProps={dragHandleProps}
          menu={renderMenu}
          onClick={multiAssetsActions.isSelecting ? onToggle : onClick}
          rightContent={size}
          hasRightContents={!!size}
        >
          {matchedDescription
            ? matcher.boldSnippetsWithScrolling(matchedDescription, 40)
            : matcher.boldSnippets(asset.name)}
        </ListItem>
      </Tooltip>
      <UiActionsOverlay uiId={mkSiteScopedUiId(asset)} />
    </DraggableInsertable>
  );
});

export const ImageAssetSidebarPopup = observer(
  function ImageAssetSidebarPopup(props: {
    studioCtx: StudioCtx;
    asset: ImageAsset;
    editable: boolean;
    onClose: () => void;
    autoFocusTitle?: boolean;
    autoDescribe?: boolean;
  }) {
    const {
      studioCtx,
      asset,
      editable,
      onClose,
      autoFocusTitle,
      autoDescribe,
    } = props;
    const showDescription =
      !!asset.dataUri &&
      asset.type === ImageAssetType.Picture &&
      studioCtx.appCtx.appConfig.enableImageDescriptions;

    const handleUploaded = async (image: ResizableImage, file?: File) => {
      const { imageResult, opts } = await studioCtx.app.withSpinner(
        (async () => {
          return await maybeUploadImage(
            studioCtx.appCtx,
            image,
            asset.type as ImageAssetType,
            file,
            { autoDescribe: true },
          );
        })(),
      );
      if (!imageResult || !opts) {
        return;
      }
      return studioCtx.change(() => {
        studioCtx
          .siteOps()
          .updateImageAsset(asset, imageResult, opts.description);
        if (
          file &&
          (asset.name.startsWith("image") || asset.name.startsWith("icon"))
        ) {
          studioCtx.tplMgr().renameImageAsset(asset, file.name);
        }
        return ok();
      });
    };

    return (
      <SidebarModal
        title={
          <>
            <Icon
              icon={ImageBlockIcon}
              className="mr-sm mixin-fg custom-svg-icon--lg"
            />

            <SimpleTextbox
              defaultValue={asset.name}
              disabled={!editable}
              onValueChange={(name) =>
                studioCtx.changeUnsafe(() =>
                  studioCtx.tplMgr().renameImageAsset(asset, name),
                )
              }
              placeholder={"(unnamed asset)"}
              autoFocus={autoFocusTitle}
              selectAllOnFocus={true}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onClose();
                }
              }}
              fontSize="xlarge"
              fontStyle="bold"
            />
          </>
        }
        show={true}
        onClose={onClose}
      >
        <div>
          {asset.dataUri && (
            <>
              <ImagePreview
                uri={asset.dataUri}
                style={{
                  height: 200,
                }}
                size="contain"
                showCheckboard={true}
              />
            </>
          )}

          {editable && (
            <div className="panel-content dimfg flex-col">
              {showDescription && (
                <ImageAssetDescription
                  key={asset.uuid}
                  studioCtx={studioCtx}
                  asset={asset}
                  autoDescribe={autoDescribe}
                />
              )}
              <div className="mb-sm">Upload a new image</div>
              <ImageUploader
                accept={asset.type === ImageAssetType.Picture ? "image" : "svg"}
                onUploaded={handleUploaded}
              />

              <div className="mv-sm">or paste a new image from clipboard</div>
              <ImagePaster onPasted={handleUploaded} />
            </div>
          )}
        </div>
      </SidebarModal>
    );
  },
);

function getImageAssetsPermissions(studioCtx: StudioCtx) {
  const panelPermission = studioCtx.getLeftTabPermission("images");
  const iconsPermission = studioCtx.getLeftTabPermission("iconsSection");
  const imagesPermission = studioCtx.getLeftTabPermission("imagesSection");
  return {
    canReadIcons: canRead(panelPermission, iconsPermission),
    canWriteIcons: canWrite(panelPermission, iconsPermission),
    canReadImages: canRead(panelPermission, imagesPermission),
    canWriteImages: canWrite(panelPermission, imagesPermission),
  };
}
