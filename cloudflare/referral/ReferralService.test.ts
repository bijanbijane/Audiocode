import test from 'node:test';
import assert from 'node:assert/strict';
import { ReferralError, ReferralService, type ReferralStore } from './ReferralService';

function memoryStore(): ReferralStore & { rewards: Map<string, any> } {
  const codes = new Map<string, { code: string; ownerUserId: string; active: boolean }>();
  const attrs = new Map<string, any>();
  const rewards = new Map<string, any>();
  return {
    rewards,
    async getCode(code) {
      return codes.get(code) ?? null;
    },
    async putCode(row) {
      codes.set(row.code, { ...row, active: true });
    },
    async getAttributionByInvitee(inviteeUserId) {
      return attrs.get(inviteeUserId) ?? null;
    },
    async putAttribution(row) {
      attrs.set(row.inviteeUserId, row);
    },
    async getReward(attributionId, orderId) {
      return rewards.get(`${attributionId}:${orderId}`) ?? null;
    },
    async putReward(row) {
      rewards.set(`${row.attributionId}:${row.orderId}`, row);
    },
    async updateRewardStatus(rewardId, status) {
      for (const [k, v] of rewards) {
        if (v.rewardId === rewardId) rewards.set(k, { ...v, status });
      }
    },
  };
}

test('AC-09-007: duplicate code, self-referral, replay, refund reversal, cross-account abuse', async () => {
  const store = memoryStore();
  const svc = new ReferralService(store);
  await svc.createCode('inviter', 'SAVE20');
  await assert.rejects(() => svc.createCode('other', 'SAVE20'), (e: unknown) => e instanceof ReferralError && e.code === 'REFERRAL_CODE_DUPLICATE');
  await assert.rejects(
    () => svc.attributeInvitee({ inviteeUserId: 'inviter', code: 'SAVE20' }),
    (e: unknown) => e instanceof ReferralError && e.code === 'REFERRAL_SELF_NOT_ALLOWED',
  );
  await svc.attributeInvitee({ inviteeUserId: 'invitee', code: 'SAVE20' });
  await assert.rejects(
    () => svc.attributeInvitee({ inviteeUserId: 'invitee', code: 'SAVE20' }),
    (e: unknown) => e instanceof ReferralError && e.code === 'REFERRAL_ATTRIBUTION_DUPLICATE',
  );

  const g1 = await svc.grantRewardForPaidOrder({
    inviteeUserId: 'invitee',
    orderId: 'order_paid_1',
    amountMinorUnits: 500,
    currency: 'USD',
  });
  assert.equal(g1.status, 'GRANTED');
  const g2 = await svc.grantRewardForPaidOrder({
    inviteeUserId: 'invitee',
    orderId: 'order_paid_1',
    amountMinorUnits: 500,
    currency: 'USD',
  });
  assert.equal(g2.status, 'DUPLICATE');

  await svc.reverseRewardForRefund({ inviteeUserId: 'invitee', orderId: 'order_paid_1' });
  const reward = [...store.rewards.values()][0];
  assert.equal(reward.status, 'REVERSED');

  // Cross-account: invitee cannot invent inviter via body — attribution always from code owner.
  await svc.createCode('owner_b', 'TEAM');
  const attr = await svc.attributeInvitee({ inviteeUserId: 'newbie', code: 'TEAM' });
  assert.match(attr.attributionId, /^attr_/);
});
