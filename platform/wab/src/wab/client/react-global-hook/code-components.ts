import { GlobalHookCtx } from "@/wab/client/react-global-hook/types";
import {
  isPlainObjectPropType,
  maybePropTypeToDisplayName,
  maybePropTypeToRequired,
} from "@/wab/shared/code-components/code-components";
import { hackyCast, isNonNil } from "@/wab/shared/common";
import { isCodeComponent } from "@/wab/shared/core/components";
import { InvalidArgMeta, ValidationType } from "@/wab/shared/core/invalid-arg";
import { isTplComponent } from "@/wab/shared/core/tpls";
import { ValNode, isValComponent } from "@/wab/shared/core/val-nodes";
import { TplNode } from "@/wab/shared/model/classes";

export function validateCodeComponentParams(opts: {
  globalHookCtx: GlobalHookCtx;
  frameUid: number | undefined;
  instanceKey: string;
  tplNode: TplNode;
  valNode: ValNode;
}) {
  const { globalHookCtx, frameUid, instanceKey, tplNode, valNode } = opts;
  if (
    isTplComponent(tplNode) &&
    isCodeComponent(tplNode.component) &&
    tplNode.component._meta &&
    isValComponent(valNode)
  ) {
    const meta = tplNode.component._meta;
    const ccContextData = frameUid
      ? globalHookCtx.frames.get(frameUid)?.contextData.get(instanceKey)
      : undefined;
    const invalidArgs: InvalidArgMeta[] = tplNode.component.params
      .map((p) => {
        const propType = meta.props[p.variable.name];
        if (!isPlainObjectPropType(propType)) {
          return undefined;
        }
        const displayLabel =
          maybePropTypeToDisplayName(propType) ?? p.variable.name;
        if (
          maybePropTypeToRequired(propType) &&
          valNode.codeComponentProps[p.variable.name] == null
        ) {
          return {
            param: p,
            validationType: ValidationType.Required,
            displayLabel,
          };
        }
        if ("validator" in propType && propType.validator) {
          const res = hackyCast(propType).validator(
            valNode.codeComponentProps[p.variable.name],
            valNode.codeComponentProps,
            ccContextData,
            { path: [p.variable.name] },
          );
          if (res !== true) {
            return {
              param: p,
              validationType: ValidationType.Custom,
              displayLabel,
              message: res,
            };
          }
        }
        return undefined;
      })
      .filter(isNonNil);
    if (invalidArgs.length > 0) {
      valNode.invalidArgs = invalidArgs;
    }
  }
}
