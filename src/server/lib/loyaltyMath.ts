export type LoyaltyTierId = 'bronze' | 'silver' | 'gold' | 'platinum';

export interface LoyaltyProgramSettings {
  isEnabled: boolean;
  pointsPerSpendUnit: number;
  spendUnitInr: number;
  minOrderAmountInr: number;
  pointValueInr: number;
  minRedeemPoints: number;
  silverThresholdPoints: number;
  goldThresholdPoints: number;
  platinumThresholdPoints: number;
  silverMultiplier: number;
  goldMultiplier: number;
  platinumMultiplier: number;
}

export interface LoyaltyTierResolution {
  id: LoyaltyTierId;
  label: string;
  multiplier: number;
  nextTierLabel: string | null;
  pointsToNextTier: number | null;
}

export const DEFAULT_LOYALTY_SETTINGS: LoyaltyProgramSettings = {
  isEnabled: true,
  pointsPerSpendUnit: 1,
  spendUnitInr: 100,
  minOrderAmountInr: 100,
  pointValueInr: 0.5,
  minRedeemPoints: 100,
  silverThresholdPoints: 250,
  goldThresholdPoints: 750,
  platinumThresholdPoints: 1500,
  silverMultiplier: 1.25,
  goldMultiplier: 1.5,
  platinumMultiplier: 2.0,
};

function readPositiveNumber(val: unknown, fallback: number, min = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < min) return fallback;
  return num;
}

export function extractLoyaltySettings(
  settingsJson: Record<string, unknown> | null | undefined
): LoyaltyProgramSettings {
  const raw =
    settingsJson && typeof settingsJson.loyaltyProgram === 'object' && settingsJson.loyaltyProgram !== null
      ? (settingsJson.loyaltyProgram as Record<string, unknown>)
      : {};

  const silverThresholdPoints = Math.round(
    readPositiveNumber(raw.silverThresholdPoints, DEFAULT_LOYALTY_SETTINGS.silverThresholdPoints, 10)
  );
  const goldThresholdPoints = Math.max(
    silverThresholdPoints + 50,
    Math.round(readPositiveNumber(raw.goldThresholdPoints, DEFAULT_LOYALTY_SETTINGS.goldThresholdPoints, 50))
  );
  const platinumThresholdPoints = Math.max(
    goldThresholdPoints + 50,
    Math.round(
      readPositiveNumber(raw.platinumThresholdPoints, DEFAULT_LOYALTY_SETTINGS.platinumThresholdPoints, 100)
    )
  );

  return {
    isEnabled: raw.isEnabled === undefined ? DEFAULT_LOYALTY_SETTINGS.isEnabled : Boolean(raw.isEnabled),
    pointsPerSpendUnit: readPositiveNumber(
      raw.pointsPerSpendUnit,
      DEFAULT_LOYALTY_SETTINGS.pointsPerSpendUnit,
      0.1
    ),
    spendUnitInr: readPositiveNumber(raw.spendUnitInr, DEFAULT_LOYALTY_SETTINGS.spendUnitInr, 1),
    minOrderAmountInr: readPositiveNumber(
      raw.minOrderAmountInr,
      DEFAULT_LOYALTY_SETTINGS.minOrderAmountInr,
      0
    ),
    pointValueInr: readPositiveNumber(raw.pointValueInr, DEFAULT_LOYALTY_SETTINGS.pointValueInr, 0.05),
    minRedeemPoints: Math.round(
      readPositiveNumber(raw.minRedeemPoints, DEFAULT_LOYALTY_SETTINGS.minRedeemPoints, 1)
    ),
    silverThresholdPoints,
    goldThresholdPoints,
    platinumThresholdPoints,
    silverMultiplier: readPositiveNumber(
      raw.silverMultiplier,
      DEFAULT_LOYALTY_SETTINGS.silverMultiplier,
      1
    ),
    goldMultiplier: readPositiveNumber(raw.goldMultiplier, DEFAULT_LOYALTY_SETTINGS.goldMultiplier, 1),
    platinumMultiplier: readPositiveNumber(
      raw.platinumMultiplier,
      DEFAULT_LOYALTY_SETTINGS.platinumMultiplier,
      1
    ),
  };
}

export function resolveLoyaltyTier(
  points: number,
  settings: LoyaltyProgramSettings = DEFAULT_LOYALTY_SETTINGS
): LoyaltyTierResolution {
  const safePoints = Math.max(0, Math.round(points));

  if (safePoints >= settings.platinumThresholdPoints) {
    return {
      id: 'platinum',
      label: 'Platinum',
      multiplier: settings.platinumMultiplier,
      nextTierLabel: null,
      pointsToNextTier: null,
    };
  }

  if (safePoints >= settings.goldThresholdPoints) {
    return {
      id: 'gold',
      label: 'Gold',
      multiplier: settings.goldMultiplier,
      nextTierLabel: 'Platinum',
      pointsToNextTier: settings.platinumThresholdPoints - safePoints,
    };
  }

  if (safePoints >= settings.silverThresholdPoints) {
    return {
      id: 'silver',
      label: 'Silver',
      multiplier: settings.silverMultiplier,
      nextTierLabel: 'Gold',
      pointsToNextTier: settings.goldThresholdPoints - safePoints,
    };
  }

  return {
    id: 'bronze',
    label: 'Bronze',
    multiplier: 1,
    nextTierLabel: 'Silver',
    pointsToNextTier: settings.silverThresholdPoints - safePoints,
  };
}

export function calculatePointsEarned(
  orderTotalInr: number,
  currentCustomerPoints: number,
  settings: LoyaltyProgramSettings = DEFAULT_LOYALTY_SETTINGS
): number {
  if (!settings.isEnabled) return 0;
  if (!Number.isFinite(orderTotalInr) || orderTotalInr < settings.minOrderAmountInr) {
    return 0;
  }
  if (settings.spendUnitInr <= 0 || settings.pointsPerSpendUnit <= 0) {
    return 0;
  }

  const tier = resolveLoyaltyTier(currentCustomerPoints, settings);
  const baseUnits = orderTotalInr / settings.spendUnitInr;
  const rawPoints = baseUnits * settings.pointsPerSpendUnit * tier.multiplier;
  return Math.max(0, Math.floor(rawPoints));
}

export function calculateRedemptionValueInr(
  points: number,
  settings: LoyaltyProgramSettings = DEFAULT_LOYALTY_SETTINGS
): number {
  const safePoints = Math.max(0, Math.round(points));
  return Number((safePoints * settings.pointValueInr).toFixed(2));
}

export function computeEffectiveYieldPercent(
  settings: LoyaltyProgramSettings,
  tierMultiplier = 1
): number {
  if (!settings.isEnabled || settings.spendUnitInr <= 0) return 0;
  const rewardPerUnit = settings.pointsPerSpendUnit * tierMultiplier * settings.pointValueInr;
  return Number(((rewardPerUnit / settings.spendUnitInr) * 100).toFixed(2));
}
