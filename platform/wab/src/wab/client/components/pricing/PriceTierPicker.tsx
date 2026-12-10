import { AppCtx } from "@/wab/client/app-ctx";
import GlobalContextsProvider from "@/wab/client/plasmic/plasmic_kit_dashboard/PlasmicGlobalContextsProvider";
import { PlasmicPriceTier__VariantsArgs } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTier";
import { PlasmicPriceTierBasic } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierBasic";
import { PlasmicPriceTierEnterprise } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierEnterprise";
import { PlasmicPriceTierEnterpriseLegacy } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierEnterpriseLegacy";
import { PlasmicPriceTierFree } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierFree";
import { PlasmicPriceTierFreeLegacy } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierFreeLegacy";
import { PlasmicPriceTierGrandfathered } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierGrandfathered";
import { PlasmicPriceTierGrowth } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierGrowth";
import { PlasmicPriceTierPicker } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierPicker";
import { PlasmicPriceTierPro } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierPro";
import { PlasmicPriceTierProLegacy } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierProLegacy";
import { PlasmicPriceTierScale } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierScale";
import { PlasmicPriceTierScaleLegacy } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierScaleLegacy";
import { PlasmicPriceTierStarterLegacy } from "@/wab/client/plasmic/plasmic_kit_pricing/PlasmicPriceTierStarterLegacy";
import { ApiFeatureTier, BillingFrequency } from "@/wab/shared/ApiSchema";
import { calculateBill } from "@/wab/shared/billing/billing-util";
import { unreachable } from "@/wab/shared/common";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { isEnterprise } from "@/wab/shared/pricing/pricing-utils";
import { HTMLElementRefOf } from "@plasmicapp/react-web";
import * as React from "react";

/** A card's status in the app. Only the marketing site offers sign-up. */
export type PriceTierStatus = Exclude<
  NonNullable<PlasmicPriceTier__VariantsArgs["status"]>,
  "signUp"
>;

type PlanCard = typeof PlasmicPriceTierStarterLegacy;

/**
 * The cards for one set of plans. Each card holds its plan's copy and prices,
 * which are kept in sync with Stripe by hand in Studio.
 */
interface Lineup {
  free: PlanCard;
  enterprise: PlanCard;
  /** Cards for the plans on sale, in display order, by ApiFeatureTier name. */
  plans: Record<string, PlanCard>;
  /** Cards for retired plans, shown to teams still on one, by tier name. */
  retired: Record<string, PlanCard>;
}

const LINEUP_2023: Lineup = {
  free: PlasmicPriceTierFreeLegacy,
  enterprise: PlasmicPriceTierEnterpriseLegacy,
  plans: {
    Starter: PlasmicPriceTierStarterLegacy,
    Pro: PlasmicPriceTierProLegacy,
    Team: PlasmicPriceTierScaleLegacy,
  },
  retired: {},
};

const LINEUP_2026: Lineup = {
  free: PlasmicPriceTierFree,
  enterprise: PlasmicPriceTierEnterprise,
  plans: {
    pro2026: PlasmicPriceTierPro,
    Team: PlasmicPriceTierScale,
  },
  retired: {
    Starter: PlasmicPriceTierStarterLegacy,
    Pro: PlasmicPriceTierProLegacy,
    Basic: PlasmicPriceTierBasic,
    Growth: PlasmicPriceTierGrowth,
  },
};

const LEGACY_DESCRIPTION =
  "This is a legacy plan that is no longer offered to new customers. Upgrade for latest features.";

const ENTERPRISE_CONTACT_URL = "https://www.plasmic.app/enterprise-contact";

const numberFormat = new Intl.NumberFormat("en-US");
const usdFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function formatUsd(amount: number) {
  return `$${usdFormat.format(amount)}`;
}

/**
 * The price slots of a card, computed from the team's own tier. A card's
 * Studio prices only match the latest tier of that name, but a team on a
 * retired plan may be on an older one, and the checkout bills from the tier.
 */
function getPriceSlots(tier: ApiFeatureTier, billingFreq: BillingFrequency) {
  // A seats-only tier (no minimum) is priced per seat
  const perSeat = tier.minUsers === 0;
  const bill = calculateBill(tier, Math.max(1, tier.minUsers), billingFreq);
  const months = billingFreq === "year" ? 12 : 1;
  return {
    price: formatUsd(bill.total / months),
    priceUnit: perSeat ? "/ seat / month" : "/ month",
    subprice:
      billingFreq === "year"
        ? `${formatUsd(bill.total)} billed yearly`
        : "Billed monthly",
  };
}

/** The usage slots of a card, computed from the team's own tier. */
function getUsageSlots(tier: ApiFeatureTier, billingFreq: BillingFrequency) {
  const minSeats = Math.max(1, tier.minUsers);
  const months = billingFreq === "year" ? 12 : 1;
  const seatPrice = calculateBill(tier, minSeats, billingFreq).seatPrice;
  const fixedSeats = tier.maxUsers === tier.minUsers;
  return {
    seats: fixedSeats ? `${minSeats}` : `${minSeats}+`,
    ...(!fixedSeats && {
      extraSeatPrice: `${formatUsd(seatPrice / months)} / seat`,
    }),
    // Leave the card's copy when the tier doesn't set an allowance
    ...(tier.monthlyAiCreditsPerSeat != null && {
      aiCredits: `${numberFormat.format(tier.monthlyAiCreditsPerSeat)} / seat`,
    }),
    ...(tier.monthlyCdnGb != null && {
      cdn: `${numberFormat.format(tier.monthlyCdnGb)} GB`,
    }),
  };
}

interface PriceTierPickerProps {
  className?: string;
  appCtx: AppCtx;
  // Which tiers should we offer?
  availableTiers: ApiFeatureTier[];
  // Which tier are we currently on?
  // If null, assume we're on the free tier
  currentFeatureTier?: ApiFeatureTier;
  // Callback when selecting a feature
  onSelectFeatureTier: (tier: ApiFeatureTier) => Promise<void>;
  // Settings can offer seat management on the current paid plan.
  onManageSeats?: () => Promise<void>;
  // If false, the team already had a free trial before
  canStartFreeTrial: boolean;
  // Callback when starting a free trial. Required when canStartFreeTrial is.
  onStartFreeTrial?: () => Promise<void>;
  // If true, is currently on a free trial
  isFreeTrialTeam: boolean;
  // Disable all buttons
  disabled?: boolean;
  // Hide whichever is the current tier
  hideCurrentTier?: boolean;
  // Hide the current tier when it is no longer offered
  hideLegacyTier?: boolean;
  // Hide the free tier
  hideFree?: boolean;
  // Hide the enterprise tier
  hideEnterprise?: boolean;
  billingFrequency?: BillingFrequency;
  showBillingFrequencyToggle?: {
    onSetBillingFreq: (freq: BillingFrequency) => void;
    disabled?: boolean;
  };
  // Manually override what gets shown on every tier button (via `status` variant)
  overrideStatus?: PriceTierStatus;
}

function PriceTierPicker_(
  props: PriceTierPickerProps,
  ref: HTMLElementRefOf<"div">,
) {
  const {
    className,
    appCtx,
    availableTiers,
    currentFeatureTier,
    onSelectFeatureTier,
    onManageSeats,
    canStartFreeTrial,
    onStartFreeTrial,
    isFreeTrialTeam,
    disabled,
    hideCurrentTier,
    hideLegacyTier,
    hideFree,
    hideEnterprise,
    billingFrequency,
    showBillingFrequencyToggle,
    overrideStatus,
  } = props;
  const lineup = DEVFLAGS.pricing2026 ? LINEUP_2026 : LINEUP_2023;
  const freeTier = DEVFLAGS.freeTier;
  const billingFreq = billingFrequency ?? "month";
  const isOnFreeTier =
    !currentFeatureTier || freeTier.id === currentFeatureTier.id;
  const isOnEnterprise = isEnterprise(currentFeatureTier);

  const manageSeats =
    !disabled && !isFreeTrialTeam && !overrideStatus && !isOnFreeTier
      ? onManageSeats
      : undefined;
  const currentStatus: PriceTierStatus = manageSeats
    ? "manageSeats"
    : "current";

  const getStatus = (tier: ApiFeatureTier): PriceTierStatus => {
    const isCurrent =
      (!currentFeatureTier && tier === freeTier) ||
      tier.id === currentFeatureTier?.id;
    if (overrideStatus) {
      return overrideStatus;
    } else if (isCurrent) {
      return isFreeTrialTeam ? "freeTrialCurrent" : currentStatus;
    } else if (tier === freeTier || disabled) {
      return "unavailable";
    } else if (
      canStartFreeTrial &&
      isOnFreeTier &&
      appCtx.appConfig.freeTrial
    ) {
      return "startFreeTrial";
    } else {
      return "upgrade";
    }
  };

  const onSelect = async (tier: ApiFeatureTier, status: PriceTierStatus) => {
    switch (status) {
      case "manageSeats":
        await manageSeats?.();
        return;
      case "current":
      case "unavailable":
        return;
      case "startFreeTrial":
        await onStartFreeTrial?.();
        return;
      case "contact":
        window.open(ENTERPRISE_CONTACT_URL, "_blank");
        return;
      case "upgrade":
      case "goBack":
      case "freeTrialCurrent":
        // On a trial, picking the trial's plan converts it to a paid one
        await onSelectFeatureTier(tier);
        return;
      default:
        unreachable(status);
    }
  };

  const shouldHide = (status: PriceTierStatus) =>
    (hideCurrentTier && status === currentStatus) || isOnEnterprise;

  const renderCard = (Card: PlanCard, tier: ApiFeatureTier) => {
    const status = getStatus(tier);
    if (shouldHide(status)) {
      return null;
    }
    return (
      <Card
        key={tier.id}
        billingFrequency={billingFreq}
        status={status}
        onSelect={() => void onSelect(tier, status)}
      />
    );
  };

  /**
   * The card for a tier with no card among the plans on sale: the plan's own
   * card marked as legacy, or the generic grandfathered card. Either way, the
   * prices come from the tier itself.
   */
  const renderRetiredCard = (
    tier: ApiFeatureTier,
    status: PriceTierStatus,
    select: () => void,
  ) => {
    const RetiredCard = lineup.retired[tier.name];
    if (!RetiredCard) {
      return (
        <PlasmicPriceTierGrandfathered
          key={tier.id}
          billingFrequency={billingFreq}
          status={status}
          onSelect={select}
          card={getPriceSlots(tier, billingFreq)}
        />
      );
    }
    return (
      <RetiredCard
        key={tier.id}
        billingFrequency={billingFreq}
        status={status}
        onSelect={select}
        // Starter and Pro share their card with the 2023 lineup, where
        // they're on sale, so the legacy copy is set here. Retired cards only
        // exist in the 2026 lineup, where every plan shows its allowances.
        card={{
          tier: `Legacy ${tier.name}`,
          description: LEGACY_DESCRIPTION,
          hideUsage: false,
          ...getPriceSlots(tier, billingFreq),
          ...getUsageSlots(tier, billingFreq),
        }}
      />
    );
  };

  // The team's plan when it's no longer on sale
  const retiredTier =
    !hideLegacyTier &&
    !hideCurrentTier &&
    !isOnFreeTier &&
    !isOnEnterprise &&
    currentFeatureTier &&
    !availableTiers.some((t) => t.id === currentFeatureTier.id)
      ? currentFeatureTier
      : undefined;

  // Tiers on sale that the lineup has no card for, such as a retired plan
  // picked for a seat change in checkout. Enterprise has its own card.
  const cardlessTiers = availableTiers.filter(
    (t) => !lineup.plans[t.name] && !isEnterprise(t) && t.id !== freeTier.id,
  );

  const cards = [
    retiredTier &&
      renderRetiredCard(retiredTier, currentStatus, () => void manageSeats?.()),
    ...cardlessTiers.map((tier) => {
      const status = getStatus(tier);
      return shouldHide(status)
        ? null
        : renderRetiredCard(tier, status, () => void onSelect(tier, status));
    }),
    !hideFree && renderCard(lineup.free, freeTier),
    ...Object.entries(lineup.plans).map(([name, Card]) => {
      const tier = availableTiers.find((t) => t.name === name);
      return tier && renderCard(Card, tier);
    }),
    !hideEnterprise && (
      <lineup.enterprise
        key="enterprise"
        billingFrequency={billingFreq}
        status={isOnEnterprise ? "current" : "contact"}
        // Enterprise is a custom contract: never route it to Stripe checkout
        onSelect={() => {
          if (!isOnEnterprise) {
            window.open(ENTERPRISE_CONTACT_URL, "_blank");
          }
        }}
      />
    ),
  ];

  return (
    <GlobalContextsProvider>
      <PlasmicPriceTierPicker
        root={{ ref }}
        className={className}
        billingFrequency={billingFreq}
        hideCancel={true}
        hideBillingToggle={!showBillingFrequencyToggle}
        hideFooter={true}
        tiers={cards}
        billingFrequencyToggle={{
          // Don't let users switch billingFreq if they already have a subscription
          isDisabled: showBillingFrequencyToggle?.disabled,
          isChecked: billingFrequency === "year",
          onChange: (checked: boolean) => {
            showBillingFrequencyToggle?.onSetBillingFreq(
              checked ? "year" : "month",
            );
          },
        }}
      />
    </GlobalContextsProvider>
  );
}

const PriceTierPicker = React.forwardRef(PriceTierPicker_);
export default PriceTierPicker;
