import { CopilotPromptInput } from "@/wab/client/components/copilot/CopilotPromptInput";
import { ImageAssetDescriptionTooltip } from "@/wab/client/components/widgets/DetailedTooltips";
import { Icon } from "@/wab/client/components/widgets/Icon";
import { LabelWithDetailedTooltip } from "@/wab/client/components/widgets/LabelWithDetailedTooltip";
import { describeImage } from "@/wab/client/image/describe";
import SpinnerIcon from "@/wab/client/plasmic/plasmic_kit_data_binding/icons/PlasmicIcon__Spinner";
import SparklesIcon from "@/wab/client/plasmic/plasmic_kit_icons/icons/PlasmicIcon__SparklesSvg";
import { StudioCtx } from "@/wab/client/studio-ctx/StudioCtx";
import useDebounce from "@/wab/commons/components/use-debounce";
import { spawn } from "@/wab/shared/common";
import { getDescribableImageUrl } from "@/wab/shared/core/image-assets";
import { ImageAsset } from "@/wab/shared/model/classes";
import { observer } from "mobx-react";
import { ok } from "neverthrow";
import React from "react";

const MaxDescriptionLength = 200;

export const ImageAssetDescription = observer(
  function ImageAssetDescription(props: {
    studioCtx: StudioCtx;
    asset: ImageAsset;
    autoDescribe?: boolean;
  }) {
    const { studioCtx, asset, autoDescribe } = props;
    const description = asset.description ?? "";

    const [draft, setDraft] = React.useState(description);
    const [status, setStatus] = React.useState<"describing" | "failed">();
    const empty = draft === "";

    // The description as this field last saved or saw it.
    const savedRef = React.useRef(description);
    const draftRef = React.useRef(draft);
    draftRef.current = draft;

    const save = (value: string) => {
      if (value === savedRef.current) {
        return;
      }
      savedRef.current = value;
      spawn(
        studioCtx.change(() => {
          asset.description = value || null;
          return ok();
        }),
      );
    };

    const debouncedDraft = useDebounce(draft, 1000);
    React.useEffect(() => save(debouncedDraft), [debouncedDraft]);
    // Set once this field is closed. A description that arrives later is dropped.
    const closedRef = React.useRef(false);
    React.useEffect(() => {
      closedRef.current = false;
      return () => {
        closedRef.current = true;
        save(draftRef.current);
      };
    }, []);

    // Show changes made elsewhere
    React.useEffect(() => {
      if (description !== savedRef.current) {
        savedRef.current = description;
        setDraft(description);
      }
    }, [description]);

    const imageUrl = getDescribableImageUrl(asset);

    const describe = async (url: string) => {
      save(draft);
      setStatus("describing");
      const result = await describeImage(studioCtx.appCtx, {
        type: "url",
        url,
      });
      if (
        closedRef.current ||
        asset.dataUri !== url ||
        (asset.description ?? "") !== draft
      ) {
        setStatus(undefined);
        return;
      }

      if (!result) {
        setStatus("failed");
        return;
      }

      setStatus(undefined);
      await studioCtx.change(() => {
        asset.description = result;
        return ok();
      });
    };

    React.useEffect(() => {
      if (autoDescribe && imageUrl) {
        spawn(describe(imageUrl));
      }
    }, []);

    const describing = status === "describing";

    return (
      <div className="flex-col gap-xsm mb-lg">
        <div className="flex-row justify-between">
          <LabelWithDetailedTooltip tooltip={<ImageAssetDescriptionTooltip />}>
            Description
          </LabelWithDetailedTooltip>
          <span>{`${draft.length} / ${MaxDescriptionLength}`}</span>
        </div>
        <CopilotPromptInput
          placeholder="Add default alt text for this image"
          status={status === "failed" ? "error" : undefined}
          helperText={
            status === "failed"
              ? { children: "Couldn't describe this image. Please try again!" }
              : undefined
          }
          imageUploadIcon={{ render: () => null }}
          imageUploadContainer={{ render: () => null }}
          textAreaInput={{
            value: draft,
            rows: 4,
            maxLength: MaxDescriptionLength,
            "aria-label": "Description",
            disabled: describing,
            autoResize: false,
            resize: "none",
            onChange: (e) => {
              // Alt text is a single line.
              setDraft(e.target.value.replace(/\s*\n\s*/g, " "));
              setStatus(undefined);
            },
            onBlur: () => save(draft),
          }}
          runPromptBtn={{
            render: (ps, Comp) =>
              imageUrl && empty ? (
                <Comp
                  {...ps}
                  tooltip="Describe with AI"
                  aria-label="Describe with AI"
                  disabled={describing}
                  onClick={() => spawn(describe(imageUrl))}
                >
                  <Icon icon={describing ? SpinnerIcon : SparklesIcon} />
                </Comp>
              ) : null,
          }}
        />
      </div>
    );
  },
);
