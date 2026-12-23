import { NewFrameOpts } from "@/wab/client/components/canvas/site-ops";
import {
  MenuBuilder,
  MenuSearchItem,
} from "@/wab/client/components/menu-builder";
import sty from "@/wab/client/components/menus/AddArtboardMenu.module.sass";
import { Matcher } from "@/wab/client/components/view-common";
import { Icon } from "@/wab/client/components/widgets/Icon";
import ComponentIcon from "@/wab/client/plasmic/plasmic_kit/PlasmicIcon__Component";
import PageIcon from "@/wab/client/plasmic/plasmic_kit_design_system/icons/PlasmicIcon__Page";
import { StudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import {
  CENTERED_FRAME_SIZE,
  FrameSize,
  deriveInitFrameSettings,
  isMixedArena,
} from "@/wab/shared/Arenas";
import { spawn } from "@/wab/shared/common";
import {
  ComponentType,
  isCodeComponent,
  isFrameComponent,
  isPageComponent,
} from "@/wab/shared/core/components";
import { Arena, Component } from "@/wab/shared/model/classes";
import { naturalSort } from "@/wab/shared/sort";
import { Menu } from "antd";
import React from "react";

export function AddArtboardMenu(props: {
  studioCtx: StudioCtx;
  frameOpts?: NewFrameOpts;
  previewFrame?: (size: FrameSize | null) => void;
}) {
  const { studioCtx, frameOpts, previewFrame } = props;
  const [query, setQuery] = React.useState("");
  const matcher = new Matcher(query);

  const previewHandlers = (getSize: (arena: Arena) => FrameSize) =>
    previewFrame && {
      onMouseEnter: () => {
        const arena = studioCtx.currentArena;
        if (isMixedArena(arena)) {
          previewFrame(getSize(arena));
        }
      },
      onMouseLeave: () => previewFrame(null),
    };

  const addFrameFor = (component: Component) =>
    studioCtx.siteOps().createNewFrameForMixedArena(component, frameOpts);

  const editableComponents = naturalSort(
    studioCtx.site.components.filter(
      (c) => !isCodeComponent(c) && !isFrameComponent(c),
    ),
    (c) => c.name,
  );
  const components = editableComponents.filter((c) => !isPageComponent(c));
  const pages = editableComponents.filter((c) => isPageComponent(c));
  const matchingComponents = components.filter((c) => matcher.matches(c.name));
  const matchingPages = pages.filter((c) => matcher.matches(c.name));

  const builder = new MenuBuilder();
  builder.genSection(undefined, (push) => {
    push(
      <Menu.Item
        key="scratch-artboard"
        {...previewHandlers(deriveInitFrameSettings)}
        onClick={() =>
          spawn(
            studioCtx.changeUnsafe(() => {
              const component = studioCtx
                .tplMgr()
                .addComponent({ type: ComponentType.Frame });
              addFrameFor(component);
            }),
          )
        }
      >
        Scratch artboard
      </Menu.Item>,
    );
    if (components.length > 0 || pages.length > 0) {
      builder.genSub(
        "Existing component / page",
        (pushSubItem) => {
          const groups = (
            [
              ["Components", matchingComponents, ComponentIcon],
              ["Pages", matchingPages, PageIcon],
            ] as const
          ).filter(([, group]) => group.length > 0);
          pushSubItem(
            <MenuSearchItem key="search" value={query} onChange={setQuery} />,
            <Menu.Divider key="search-divider" />,
            <Menu.ItemGroup key="list" className={sty.list}>
              {groups.length === 0 && (
                <Menu.Item key="no-matches" disabled>
                  No matches
                </Menu.Item>
              )}
              {groups.flatMap(([label, group, icon], index) => [
                index > 0 && <Menu.Divider key={`${label}-divider`} />,
                <Menu.ItemGroup key={label} title={label}>
                  {group.map((component) => (
                    <Menu.Item
                      key={`component-artboard-${component.uuid}`}
                      title={component.name}
                      {...previewHandlers((arena) =>
                        deriveInitFrameSettings(arena, component),
                      )}
                      onClick={() =>
                        spawn(
                          studioCtx.changeUnsafe(() => {
                            addFrameFor(component);
                          }),
                        )
                      }
                    >
                      <Icon className="dimfg mr-sm" icon={icon} />
                      {matcher.boldSnippets(component.name)}
                    </Menu.Item>
                  ))}
                </Menu.ItemGroup>,
              ])}
            </Menu.ItemGroup>,
          );
        },
        {
          key: "existing-component",
          popupClassName: sty.componentList,
        },
      );
    }
  });
  builder.genSection(undefined, (push) => {
    push(
      <Menu.Item
        key="new-page"
        {...previewHandlers(deriveInitFrameSettings)}
        onClick={() =>
          spawn(studioCtx.siteOps().createFrameForNewPage(frameOpts))
        }
      >
        New page
      </Menu.Item>,
      <Menu.Item
        key="new-component"
        {...previewHandlers(() => CENTERED_FRAME_SIZE)}
        onClick={() =>
          spawn(
            studioCtx
              .siteOps()
              .createFrameForNewComponent(undefined, frameOpts),
          )
        }
      >
        New component
      </Menu.Item>,
    );
  });
  return builder.build({ menuName: "add-artboard-menu" });
}
