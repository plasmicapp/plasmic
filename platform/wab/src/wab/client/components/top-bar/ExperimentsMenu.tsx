import styles from "@/wab/client/components/top-bar/ExperimentsMenu.module.scss";
import { ExperimentsState } from "@/wab/client/components/top-bar/ExperimentsState";
import { KEEP_MENU_OPEN_ATTR } from "@/wab/client/components/widgets";
import { Icon } from "@/wab/client/components/widgets/Icon";
import CheckSvgIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__CheckSvg";
import RefreshSvgIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__RefreshSvg";
import { spawn } from "@/wab/shared/common";
import { Experiment } from "@/wab/shared/experiments";
import { Menu, SubMenuProps, Tooltip } from "antd";
import { observer } from "mobx-react";
import React from "react";

const keepOpen = { [KEEP_MENU_OPEN_ATTR]: true };

export const ExperimentsMenu = observer(function ExperimentsMenu({
  state,
  ...menuProps
}: { state: ExperimentsState } & Omit<SubMenuProps, "title">) {
  React.useEffect(() => {
    spawn(state.refresh());
  }, [state]);
  const { onCount } = state;
  const pending = state.pendingKeys.length > 0;
  const everyone = state.experiments.filter((e) => e.audience === "everyone");
  const admin = state.experiments.filter((e) => e.audience === "admin");
  const renderItem = (experiment: Experiment) => {
    const { key } = experiment;
    const on = state.desired(key);
    const setByUrl = state.isSetByUrl(key);
    return (
      <Menu.Item
        key={`experiment:${key}`}
        {...keepOpen}
        role="menuitemcheckbox"
        aria-checked={on}
        disabled={setByUrl || !state.overrides || state.busy}
        onClick={() => spawn(state.toggle(key))}
        data-test-id={`experiment-${key}`}
      >
        <Tooltip title={experiment.description} placement="right">
          <span className={styles.item}>
            <span className={styles.check}>
              {on && <Icon icon={CheckSvgIcon} />}
            </span>
            <span className={styles.name}>{experiment.name}</span>
            {setByUrl && <span className={styles.hint}>Set by URL</span>}
          </span>
        </Tooltip>
      </Menu.Item>
    );
  };
  return (
    <Menu.SubMenu
      {...menuProps}
      data-test-id="experiments-menu"
      title={
        <span className={styles.title}>
          Experimental features
          {onCount > 0 && (
            <span className={styles.count} aria-label={`${onCount} on`}>
              {onCount}
            </span>
          )}
        </span>
      }
    >
      {everyone.length > 0 && (
        <Menu.ItemGroup key="everyone" title="In this browser">
          {everyone.map(renderItem)}
        </Menu.ItemGroup>
      )}
      {admin.length > 0 && (
        <Menu.ItemGroup key="admin" title="Plasmic team only">
          {admin.map(renderItem)}
        </Menu.ItemGroup>
      )}
      <Menu.Divider key="divider" />
      <Menu.Item
        key="experiments-apply"
        {...(!pending || state.busy ? keepOpen : {})}
        disabled={!pending || state.busy}
        onClick={() => spawn(state.apply())}
        data-test-id="experiments-apply"
      >
        <span className={`${styles.item} ${pending ? styles.apply : ""}`}>
          <span className={styles.check}>
            {pending && <Icon icon={RefreshSvgIcon} />}
          </span>
          {pending ? "Reload to apply" : "Everything is applied"}
        </span>
      </Menu.Item>
      <Menu.Item
        key="experiments-reset"
        {...keepOpen}
        disabled={!state.storedKeys.length || state.busy}
        onClick={() => spawn(state.reset())}
        data-test-id="experiments-reset"
      >
        <span className={styles.item}>
          <span className={styles.check} />
          Reset to defaults
        </span>
      </Menu.Item>
    </Menu.SubMenu>
  );
});
