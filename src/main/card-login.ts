import { randomUUID } from 'node:crypto';
import type { Store } from './store';

// A management login is requested explicitly; ordinary reviewer scans never log in.
export class StaffCardLogin {
  private pending: {
    id: string;
    expires: number;
    card?: { uid: string; staffId: string; token: string; expires: number };
  } | null = null;
  constructor(
    private store: () => Store,
    private now = () => Date.now(),
  ) {}
  begin() {
    this.pending = { id: randomUUID(), expires: this.now() + 60000 };
    return this.pending.id;
  }
  reset() {
    this.pending = null;
  }
  cancel(challengeId: string) {
    if (this.pending?.id === challengeId) this.reset();
  }
  scanned(uid: string) {
    const pending = this.pending;
    if (!pending) return null;
    if (this.now() > pending.expires) {
      this.reset();
      return { challengeId: pending.id, error: '刷卡等待已逾時，請重試' };
    }
    pending.card = undefined;
    const staff = this.store().resolveStaffCard(uid);
    if (!staff) return { challengeId: pending.id, error: '這張卡不是已啟用的助教卡' };
    pending.card = { uid, staffId: staff.id, token: randomUUID(), expires: this.now() + 30000 };
    return { challengeId: pending.id, token: pending.card.token, name: staff.name };
  }
  complete(challengeId: string, token: string) {
    const pending = this.pending;
    this.reset();
    if (
      !pending ||
      pending.id !== challengeId ||
      this.now() > pending.expires ||
      !pending.card ||
      pending.card.token !== token ||
      this.now() > pending.card.expires
    )
      throw new Error('助教卡登入已失效，請重新刷卡');
    const staff = this.store().resolveStaffCard(pending.card.uid);
    if (!staff || staff.id !== pending.card.staffId)
      throw new Error('助教卡已停用或變更，請重新確認');
    this.store().audit(staff.id, 'login', { method: 'card' });
    return staff;
  }
}
