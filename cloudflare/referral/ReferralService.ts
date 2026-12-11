/**
 * AC-09-007: Referral codes, attributions, reward ledger.
 * Attribution only from auth context — never trust client-supplied inviter id.
 */

export class ReferralError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
    this.name = 'ReferralError';
  }
}

export interface ReferralStore {
  getCode(code: string): Promise<{ code: string; ownerUserId: string; active: boolean } | null>;
  putCode(row: { code: string; ownerUserId: string }): Promise<void>;
  getAttributionByInvitee(inviteeUserId: string): Promise<{ attributionId: string; inviterUserId: string } | null>;
  putAttribution(row: {
    attributionId: string;
    code: string;
    inviterUserId: string;
    inviteeUserId: string;
  }): Promise<void>;
  getReward(attributionId: string, orderId: string): Promise<{ rewardId: string; status: string } | null>;
  putReward(row: {
    rewardId: string;
    attributionId: string;
    orderId: string;
    amountMinorUnits: number;
    currency: string;
    status: 'PENDING' | 'GRANTED' | 'REVERSED';
  }): Promise<void>;
  updateRewardStatus(rewardId: string, status: 'GRANTED' | 'REVERSED'): Promise<void>;
}

export class ReferralService {
  constructor(private readonly store: ReferralStore) {}

  async createCode(ownerUserId: string, code: string): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{4,32}$/.test(normalized)) {
      throw new ReferralError('REFERRAL_CODE_INVALID');
    }
    const existing = await this.store.getCode(normalized);
    if (existing) throw new ReferralError('REFERRAL_CODE_DUPLICATE');
    await this.store.putCode({ code: normalized, ownerUserId });
  }

  async attributeInvitee(params: {
    readonly inviteeUserId: string;
    readonly code: string;
  }): Promise<{ attributionId: string }> {
    const normalized = params.code.trim().toUpperCase();
    const codeRow = await this.store.getCode(normalized);
    if (!codeRow || !codeRow.active) throw new ReferralError('REFERRAL_CODE_NOT_FOUND');
    if (codeRow.ownerUserId === params.inviteeUserId) {
      throw new ReferralError('REFERRAL_SELF_NOT_ALLOWED');
    }
    const existing = await this.store.getAttributionByInvitee(params.inviteeUserId);
    if (existing) throw new ReferralError('REFERRAL_ATTRIBUTION_DUPLICATE');
    const attributionId = `attr_${params.inviteeUserId}`;
    await this.store.putAttribution({
      attributionId,
      code: normalized,
      inviterUserId: codeRow.ownerUserId,
      inviteeUserId: params.inviteeUserId,
    });
    return { attributionId };
  }

  async grantRewardForPaidOrder(params: {
    readonly inviteeUserId: string;
    readonly orderId: string;
    readonly amountMinorUnits: number;
    readonly currency: string;
  }): Promise<{ rewardId: string; status: 'GRANTED' | 'DUPLICATE' }> {
    const attr = await this.store.getAttributionByInvitee(params.inviteeUserId);
    if (!attr) throw new ReferralError('REFERRAL_ATTRIBUTION_MISSING');
    const existing = await this.store.getReward(attr.attributionId, params.orderId);
    if (existing) return { rewardId: existing.rewardId, status: 'DUPLICATE' };
    const rewardId = `rew_${params.orderId}`;
    await this.store.putReward({
      rewardId,
      attributionId: attr.attributionId,
      orderId: params.orderId,
      amountMinorUnits: params.amountMinorUnits,
      currency: params.currency,
      status: 'GRANTED',
    });
    return { rewardId, status: 'GRANTED' };
  }

  async reverseRewardForRefund(params: {
    readonly inviteeUserId: string;
    readonly orderId: string;
  }): Promise<void> {
    const attr = await this.store.getAttributionByInvitee(params.inviteeUserId);
    if (!attr) return;
    const existing = await this.store.getReward(attr.attributionId, params.orderId);
    if (!existing) return;
    await this.store.updateRewardStatus(existing.rewardId, 'REVERSED');
  }
}
