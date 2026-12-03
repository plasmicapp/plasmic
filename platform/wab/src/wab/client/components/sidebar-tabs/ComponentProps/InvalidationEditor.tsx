import { DataPickerEditor } from "@/wab/client/components/sidebar-tabs/ComponentProps/DataPickerEditor";
import styles from "@/wab/client/components/sidebar-tabs/ComponentProps/InvalidationEditor.module.scss";
import { MultiSelectEnumPropEditor } from "@/wab/client/components/sidebar-tabs/ComponentProps/MultiSelectEnumPropEditor";
import { DataPickerTypesSchema } from "@/wab/client/components/sidebar-tabs/DataBinding/DataPicker";
import { LabeledItemRow } from "@/wab/client/components/sidebar/sidebar-helpers";
import { Icon } from "@/wab/client/components/widgets/Icon";
import IconButton from "@/wab/client/components/widgets/IconButton";
import Trash2SvgIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__Trash2Svg";
import { useStudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import { MaybeWrap } from "@/wab/commons/components/ReactUtil";
import { ensure, isNonNil } from "@/wab/shared/common";
import {
  createExprForDataPickerValue,
  extractValueSavedFromDataPicker,
} from "@/wab/shared/core/exprs";
import { customFunctionId } from "@/wab/shared/core/query-ids";
import {
  ALL_QUERIES,
  SHOW_INVALIDATION_KEYS,
} from "@/wab/shared/data-sources-meta/data-sources";
import {
  Component,
  ComponentDataQuery,
  ComponentServerQuery,
  CustomFunction,
  QueryInvalidationExpr,
  QueryRef,
  isKnownComponentServerQuery,
  isKnownCustomCode,
  isKnownCustomFunctionExpr,
} from "@/wab/shared/model/classes";
import { smartHumanize } from "@/wab/shared/strs";
import { Menu } from "antd";
import { uniq } from "lodash";
import { observer } from "mobx-react";
import * as React from "react";

export const InvalidationEditor = observer(function InvalidationKeysEditor({
  value,
  onChange,
  data,
  schema,
  disabled,
  layout = "horizontal",
  component,
}: {
  value?: QueryInvalidationExpr;
  onChange: (value: QueryInvalidationExpr) => void;
  data?: Record<string, any>;
  schema?: DataPickerTypesSchema;
  disabled?: boolean;
  layout?: "vertical" | "horizontal";
  component?: Component | null;
}) {
  const studioCtx = useStudioCtx();
  const firstRenderRef = React.useRef(true);
  React.useLayoutEffect(() => {
    if (!firstRenderRef.current) {
      return;
    }
    firstRenderRef.current = false;
  }, []);
  const { invalidationQueries, invalidationKeys } = value ?? {
    invalidationQueries: [ALL_QUERIES.value] as (string | QueryRef)[],
    invalidationKeys: undefined,
  };
  const [showKeysEditor, setShowKeysEditor] = React.useState(
    isNonNil(invalidationKeys),
  );
  const [isDataPickerVisible, setIsDataPickerVisible] = React.useState(false);

  // Options list of custom functions used by all query types
  const { queryOptions, valueToRef } = React.useMemo(() => {
    const components = studioCtx.site.components;
    const dataQueries = components.flatMap((c) => c.dataQueries);
    const serverQueries = components.flatMap((c) => c.serverQueries);

    const customCodeQueries: ComponentServerQuery[] = [];
    const functionGroups = new Map<
      string,
      { func: CustomFunction; queries: ComponentServerQuery[] }
    >();
    for (const query of serverQueries) {
      const op = query.op;
      if (!op) {
        continue;
      }
      if (isKnownCustomCode(op)) {
        customCodeQueries.push(query);
      } else {
        const id = customFunctionId(op.func);
        const group = functionGroups.get(id);
        if (group) {
          group.queries.push(query);
        } else {
          functionGroups.set(id, { func: op.func, queries: [query] });
        }
      }
    }

    const valueToRefMap = new Map<
      string,
      ComponentDataQuery | ComponentServerQuery
    >();
    const options: { value: string; label: string }[] = [];
    for (const query of [...dataQueries, ...customCodeQueries]) {
      valueToRefMap.set(query.uuid, query);
      options.push({ value: query.uuid, label: query.name });
    }
    for (const [id, group] of functionGroups) {
      // Any query referencing this function serializes to the same invalidation
      // id, so any one of them can anchor the QueryRef.
      valueToRefMap.set(id, group.queries[0]);
      const fnName =
        group.func.displayName ?? smartHumanize(group.func.importName);
      const count = group.queries.length;
      options.push({
        value: id,
        label: `${fnName} (${count} ${count === 1 ? "query" : "queries"})`,
      });
    }
    return { queryOptions: options, valueToRef: valueToRefMap };
  }, [studioCtx.site.components]);

  const refToValue = (ref: QueryRef["ref"]): string => {
    if (
      isKnownComponentServerQuery(ref) &&
      ref.op &&
      isKnownCustomFunctionExpr(ref.op)
    ) {
      return customFunctionId(ref.op.func);
    }
    return ref.uuid;
  };

  const multiSelectValues = invalidationQueries
    ? invalidationQueries.find((query) => typeof query === "string")
      ? [ALL_QUERIES.value]
      : uniq(
          invalidationQueries.map((query) =>
            typeof query === "string" ? query : refToValue(query.ref),
          ),
        )
    : undefined;

  return (
    <>
      <MaybeWrap
        cond={layout === "horizontal"}
        wrapper={(children) => (
          <LabeledItemRow
            className="flex-vcenter-important"
            label={"Refresh queries"}
            key={"invalidationQueries"}
          >
            {children}
          </LabeledItemRow>
        )}
      >
        <MultiSelectEnumPropEditor
          value={multiSelectValues}
          onChange={(val) => {
            if (!val) {
              onChange(
                new QueryInvalidationExpr({
                  invalidationQueries: [],
                  invalidationKeys: invalidationKeys,
                }),
              );
            } else if (val.find((v) => v === SHOW_INVALIDATION_KEYS.value)) {
              setShowKeysEditor(true);
              if (document.activeElement instanceof HTMLElement) {
                document.activeElement?.blur();
              }
            } else if (
              !invalidationQueries.find((v) => v === ALL_QUERIES.value) &&
              val.find((v) => v === ALL_QUERIES.value)
            ) {
              onChange(
                new QueryInvalidationExpr({
                  invalidationQueries: [ALL_QUERIES.value],
                  invalidationKeys: invalidationKeys,
                }),
              );
            } else {
              onChange(
                new QueryInvalidationExpr({
                  invalidationQueries: val
                    .filter(
                      (v) =>
                        v !== ALL_QUERIES.value &&
                        v !== SHOW_INVALIDATION_KEYS.value,
                    )
                    .map((v) => {
                      return new QueryRef({
                        ref: ensure(
                          valueToRef.get(v),
                          "Selection must be a query ref",
                        ),
                      });
                    }),
                  invalidationKeys: invalidationKeys,
                }),
              );
            }
          }}
          options={[
            ALL_QUERIES,
            ...queryOptions,
            ...(showKeysEditor ? [] : [SHOW_INVALIDATION_KEYS]),
          ]}
          disabled={disabled}
        />
      </MaybeWrap>
      {showKeysEditor && (
        <LabeledItemRow
          className={
            layout === "horizontal" ? "flex-vcenter-important" : undefined
          }
          label={"Refresh query groups"}
          key={"invalidationKeys"}
          layout={layout}
          menu={
            <Menu>
              <Menu.Item
                onClick={() => {
                  onChange(
                    new QueryInvalidationExpr({
                      invalidationQueries: invalidationQueries,
                      invalidationKeys: undefined,
                    }),
                  );
                  setShowKeysEditor(false);
                }}
              >
                Remove query groups
              </Menu.Item>
            </Menu>
          }
          rightExtras={
            <IconButton
              className={styles[`rightTrashIcon--${layout}`]}
              onClick={() => {
                onChange(
                  new QueryInvalidationExpr({
                    invalidationQueries: invalidationQueries,
                    invalidationKeys: undefined,
                  }),
                );
                setShowKeysEditor(false);
              }}
            >
              <Icon icon={Trash2SvgIcon} />
            </IconButton>
          }
        >
          <DataPickerEditor
            viewCtx={studioCtx.focusedViewCtx()}
            title="Invalidation keys"
            value={extractValueSavedFromDataPicker(invalidationKeys, {
              projectFlags: studioCtx.projectFlags(),
              component: component ?? null,
              inStudio: true,
            })}
            onChange={(val) => {
              if (!val) {
                return;
              }
              const newExpr = createExprForDataPickerValue(val);
              return onChange(
                new QueryInvalidationExpr({
                  invalidationQueries: invalidationQueries,
                  invalidationKeys: newExpr,
                }),
              );
            }}
            visible={isDataPickerVisible && showKeysEditor}
            setVisible={setIsDataPickerVisible}
            expectedValues="String or List of Strings"
            data={data}
            schema={schema}
          />
        </LabeledItemRow>
      )}
    </>
  );
});
