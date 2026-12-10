import { AppCtx } from "@/wab/client/app-ctx";
import PriceTierPicker from "@/wab/client/components/pricing/PriceTierPicker";
import {
  DefaultUpsellCheckoutProps,
  PlasmicUpsellCheckout,
} from "@/wab/client/plasmic/plasmic_kit_dashboard/PlasmicUpsellCheckout";
import { ApiFeatureTier, BillingFrequency } from "@/wab/shared/ApiSchema";
import { HTMLElementRefOf } from "@plasmicapp/react-web";
import {
  CardCvcElement,
  CardExpiryElement,
  CardNumberElement,
} from "@stripe/react-stripe-js";
import { Spin } from "antd";
import * as React from "react";

interface UpsellCheckoutProps extends DefaultUpsellCheckoutProps {
  appCtx: AppCtx;
  disabled: boolean;
  isCurrentSubscription: boolean;
  hasActiveSubscription: boolean;
  currentTier: ApiFeatureTier | null;
  tier: ApiFeatureTier;
  seats: number;
  onSetSeats: (s: number) => void;
  billingFreq: BillingFrequency;
  onSetBillingFreq: (freq: BillingFrequency) => void;
  onSubmit: () => Promise<void>;
  onCancel: () => void;
  onResetTier: () => void;
}

function UpsellCheckout_(
  props: UpsellCheckoutProps,
  ref: HTMLElementRefOf<"div">,
) {
  const {
    appCtx,
    disabled,
    isCurrentSubscription,
    hasActiveSubscription,
    currentTier,
    tier,
    seats,
    onSetSeats,
    billingFreq,
    onSetBillingFreq,
    onSubmit,
    onCancel,
    onResetTier,
    ...rest
  } = props;

  return (
    <PlasmicUpsellCheckout
      root={{ ref }}
      {...rest}
      billingFrequencyToggle={{
        // Don't let users switch billingFreq if they already have a subscription
        isDisabled: hasActiveSubscription,
        isChecked: billingFreq === "year",
        onChange: (checked) => {
          if (checked) {
            onSetBillingFreq("year");
          } else {
            onSetBillingFreq("month");
          }
        },
      }}
      bill={{
        tier,
        seats,
        setSeats: onSetSeats,
        billingFreq,
      }}
      priceTierPicker={{
        // The slot's class styles the Studio placeholder (a gray box), so it
        // isn't passed to the real picker
        render: () => (
          <PriceTierPicker
            appCtx={appCtx}
            availableTiers={[tier]}
            currentFeatureTier={currentTier ?? undefined}
            onSelectFeatureTier={async () => onResetTier()}
            billingFrequency={billingFreq}
            overrideStatus="goBack"
            hideEnterprise={true}
            hideFree={true}
            hideLegacyTier={true}
            canStartFreeTrial={false}
            isFreeTrialTeam={false}
          />
        ),
      }}
      stripeCardElement={{
        render: () => <CardNumberElement />,
      }}
      stripeExpiryElement={{
        render: () => <CardExpiryElement />,
      }}
      stripeCvcElement={{
        render: () => <CardCvcElement />,
      }}
      // See Plasmic project. We have 2 of each, hidden depending on
      // whether skipCreditCard is enabled
      confirmButton={{
        disabled: disabled || isCurrentSubscription,
        onClick: onSubmit,
      }}
      confirmButton2={{
        disabled: disabled || isCurrentSubscription,
        onClick: onSubmit,
      }}
      cancelButton={{
        disabled,
        onClick: onCancel,
      }}
      cancelButton2={{
        disabled,
        onClick: onCancel,
      }}
      spinnerContainer={{
        children: disabled && <Spin />,
      }}
      spinnerContainer2={{
        children: disabled && <Spin />,
      }}
    />
  );
}

const UpsellCheckout = React.forwardRef(UpsellCheckout_);
export default UpsellCheckout;
