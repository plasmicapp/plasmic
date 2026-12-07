import {
  formatScheduleRange,
  getScheduleState,
  parseScheduleCond,
  SCHEDULE_STATE_LABELS,
} from "@/wab/client/components/splits/schedule-utils";
import { useRerenderEverySecond } from "@/wab/client/hooks/useRerenderEverySecond";
import PlasmicExperimentRow from "@/wab/client/plasmic/plasmic_kit_optimize/PlasmicExperimentRow";
import PlasmicExperimentRows from "@/wab/client/plasmic/plasmic_kit_optimize/PlasmicExperimentRows";
import { SplitType } from "@/wab/shared/core/splits";
import { isKnownSegmentSplitSlice, Split } from "@/wab/shared/model/classes";
import { localTimeZone } from "@/wab/shared/utils/date-utils";
import { Menu } from "antd";
import { observer } from "mobx-react";
import * as React from "react";
import { Temporal } from "temporal-polyfill";

export const ExperimentRows = observer(function ExperimentRows(props: {
  splits: ReadonlyArray<Split>;
  type: SplitType;
  onClick: (_: Split) => void;
  onDelete?: (_: Split) => void;
}) {
  const { splits, type, onClick, onDelete } = props;
  return (
    <PlasmicExperimentRows>
      {splits
        .filter((s) => s.splitType === type)
        .map((split) => (
          <PlasmicExperimentRow
            key={`exp-row-${split.uuid}`}
            title={split.name}
            status={
              type === SplitType.Schedule ? (
                <ScheduleStatus split={split} />
              ) : (
                split.status
              )
            }
            onClick={() => onClick(split)}
            listItem={{
              height: 48,
              menu: onDelete ? (
                <Menu>
                  <Menu.Item onClick={() => onDelete(split)}>Delete</Menu.Item>
                </Menu>
              ) : undefined,
            }}
          />
        ))}
    </PlasmicExperimentRows>
  );
});

/**
 * A schedule's state and range, e.g. "Scheduled · 11/26/26, 9:00 AM PST –
 * 11/30/26, 5:00 PM PST". Rerenders every second so the state changes on time.
 */
const ScheduleStatus = observer(function ScheduleStatus(props: {
  split: Split;
}) {
  const { split } = props;
  useRerenderEverySecond();
  const slice = split.slices[1];
  const range = parseScheduleCond(
    isKnownSegmentSplitSlice(slice) ? slice.cond : undefined,
  );
  const now = Temporal.Now.instant();
  const state = getScheduleState(split.status, range, now);
  const text = `${SCHEDULE_STATE_LABELS[state]} · ${formatScheduleRange(
    range,
    localTimeZone(),
  )}`;
  return (
    <span
      title={text}
      style={{
        display: "block",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </span>
  );
});
