/**
 * Billing guard — the credit check in front of every AI route.
 *
 * Modes:
 *   - WRITER_BILLING_ENABLED is not "true" (default): self-hosted, unbilled.
 *     The call is allowed and nothing is charged. `message` says so.
 *   - WRITER_BILLING_ENABLED=true: each call debits
 *     `services/credits.ts` (profiles.ai_credits, plus a billing_transactions
 *     row). A caller who cannot pay is refused with code
 *     `insufficient_credits`, and the route returns 402.
 *
 * The debit is a single atomic UPDATE (`WHERE id = $1 AND ai_credits >= $2`),
 * so two concurrent calls cannot both spend the last credit.
 *
 * Cost: WRITER_CREDIT_COST_PER_CALL credits per AI call, default 1.
 */
import { deductAiCredits } from '../services/credits';

export interface BillingResult {
  allowed: boolean;
  costCredits: number;
  remainingCredits: number;
  message?: string;
  error?: string;
  code?: string;
}

export function isBillingEnabled(): boolean {
  return process.env.WRITER_BILLING_ENABLED === 'true';
}

export function getModelCost(_model: string): number {
  const configured = Number(process.env.WRITER_CREDIT_COST_PER_CALL ?? 1);
  return Number.isFinite(configured) && configured >= 0 ? configured : 1;
}

export async function checkBilling(userId: string, model: string): Promise<BillingResult> {
  if (!isBillingEnabled()) {
    return {
      allowed: true,
      costCredits: 0,
      remainingCredits: Infinity,
      message: 'billing disabled — set WRITER_BILLING_ENABLED=true to charge credits',
    };
  }

  const cost = getModelCost(model);
  if (cost === 0) {
    return { allowed: true, costCredits: 0, remainingCredits: Infinity };
  }

  const { success, remaining } = await deductAiCredits(userId, cost, `ai:${model}`);
  if (!success) {
    return {
      allowed: false,
      costCredits: cost,
      remainingCredits: remaining,
      error: 'Insufficient AI credits',
      code: 'insufficient_credits',
    };
  }

  return { allowed: true, costCredits: cost, remainingCredits: remaining };
}
