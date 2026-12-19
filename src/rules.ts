export interface PenaltyTier {
  /** Applies when minutes late is at least this. */
  fromMinutes: number;
  amount: number;
}

export interface Rules {
  /** Minutes after shift start that still count as on time. Default 0. */
  graceMinutes: number;
  /**
   * Penalty for a late login: a flat amount, or tiers by minutes late
   * (the highest tier reached applies). Default 0.
   */
  latePenalty: number | PenaltyTier[];
  /**
   * A login this many minutes late or more, or no login at all, is a no-show.
   * Default: never (no-shows only when there is no login).
   */
  noShowAfterMinutes?: number;
  /** Penalty for a no-show. Default: the late penalty for the highest tier. */
  noShowPenalty?: number;
  /** Maximum total penalty per rider per calendar month. Default: no cap. */
  monthlyCap?: number;
}

export const DEFAULT_RULES: Rules = { graceMinutes: 0, latePenalty: 0 };

export function latePenaltyFor(minutesLate: number, rule: Rules['latePenalty']): number {
  if (typeof rule === 'number') return rule;
  let amount = 0;
  for (const tier of [...rule].sort((a, b) => a.fromMinutes - b.fromMinutes)) {
    if (minutesLate >= tier.fromMinutes) amount = tier.amount;
  }
  return amount;
}

export function defaultNoShowPenalty(rule: Rules['latePenalty']): number {
  if (typeof rule === 'number') return rule;
  return rule.reduce((max, t) => Math.max(max, t.amount), 0);
}
