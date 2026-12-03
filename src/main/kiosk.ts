import type { Store } from './store';
import type { Member } from '../shared/types';
import { randomUUID, createHash } from 'node:crypto';

function fingerprint(value: unknown): string {
  const stable = (v: any): any =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, stable(v[k])]),
          )
        : v;
  return createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');
}

// Main verifies a proof bound to this draft before calling a write helper; no staff session is created.
export class Kiosk {
  private pendingUid = '';
  private scanToken = '';
  private cardExpires = 0;
  private pendingStudentConfirmed = false;
  private memberId = '';
  private review: {
    id: string;
    operation: string;
    memberId: string;
    hash: string;
    expires: number;
  } | null = null;
  private reviewerCard: {
    token: string;
    uid: string;
    staffId: string;
    reviewId: string;
    expires: number;
  } | null = null;
  private failures = 0;
  private blockedUntil = 0;
  private expires = 0;
  constructor(private store: Store) {}
  reset() {
    this.finishReview();
    this.memberId = '';
    this.expires = 0;
    this.dismissCard();
  }
  dismissCard() {
    this.pendingUid = '';
    this.scanToken = '';
    this.cardExpires = 0;
    this.pendingStudentConfirmed = false;
  }
  scanned(uid: string) {
    this.finishReview();
    if (!this.store.resolveCard(uid)) {
      this.pendingUid = uid;
      this.scanToken = randomUUID();
      this.cardExpires = Date.now() + 120000;
      this.pendingStudentConfirmed = false;
    } else this.dismissCard();
    return this.scanToken;
  }
  private pendingCard(token?: string) {
    if (!this.pendingUid || Date.now() > this.cardExpires) {
      this.dismissCard();
      throw new Error('剛刷的卡片已逾時，請重新刷卡');
    }
    if (this.scanToken !== token) throw new Error('卡片已變更，請重新刷卡並核對');
    return this.pendingUid;
  }
  member(): Member | null {
    if (this.memberId && Date.now() > this.expires) {
      this.memberId = '';
      this.expires = 0;
    }
    return this.store.members().find((m) => m.id === this.memberId) ?? null;
  }
  identify(input: { studentNo?: string; uid?: string }) {
    this.finishReview();
    if (this.store.setupRequired()) throw new Error('請先完成工廠初始設定');
    const member = input.uid
      ? this.store.resolveCard(input.uid)
      : this.store
          .members()
          .find((m) => m.studentNo.toUpperCase() === input.studentNo?.trim().toUpperCase());
    if (!member) {
      this.memberId = '';
      this.expires = 0;
      throw new Error('找不到學生，請確認完整學號，或請助教建立資料／綁定學生證');
    }
    this.memberId = member.id;
    this.expires = Date.now() + 5 * 60 * 1000;
    this.pendingStudentConfirmed = true;
    return member;
  }
  private current() {
    const member = this.member();
    if (!member) throw new Error('請重新輸入學號或刷學生證');
    return member;
  }
  prepareReview(operation: string, draft: unknown) {
    this.review = {
      id: randomUUID(),
      operation,
      memberId: this.memberId,
      hash: fingerprint(draft),
      expires: Date.now() + 120000,
    };
    this.reviewerCard = null;
    return this.review.id;
  }
  finishReview() {
    this.review = null;
    this.reviewerCard = null;
  }
  approveCard(uid: string) {
    const staff = this.store.resolveStaffCard(uid);
    if (!staff || !this.review || Date.now() > this.review.expires) return null;
    this.reviewerCard = {
      token: randomUUID(),
      uid,
      staffId: staff.id,
      reviewId: this.review.id,
      expires: Date.now() + 30000,
    };
    return {
      id: staff.id,
      name: staff.name,
      token: this.reviewerCard.token,
      reviewId: this.review.id,
    };
  }
  authorizeReview(
    operation: string,
    draft: unknown,
    reviewId: string,
    approval: { kind: 'account'; name: string; password: string } | { kind: 'card'; token: string },
  ) {
    if (
      !this.review ||
      this.review.id !== reviewId ||
      this.review.operation !== operation ||
      this.review.memberId !== this.memberId ||
      this.review.hash !== fingerprint(draft) ||
      Date.now() > this.review.expires
    )
      throw new Error('確認內容已變更或逾時，請返回重新核對');
    if (Date.now() < this.blockedUntil) throw new Error('驗證嘗試過多，請稍候 30 秒');
    try {
      const staff =
        approval.kind === 'account'
          ? this.store.authenticate(approval.name, approval.password)
          : this.reviewerCard &&
              this.reviewerCard.reviewId === reviewId &&
              this.reviewerCard.token === approval.token &&
              Date.now() <= this.reviewerCard.expires
            ? this.store.resolveStaffCard(this.reviewerCard.uid)
            : null;
      if (!staff || (approval.kind === 'card' && staff.id !== this.reviewerCard?.staffId))
        throw new Error('助教卡已失效或逾時，請重新刷卡');
      this.failures = 0;
      this.store.audit(staff.id, 'reviewer.verify', { operation, method: approval.kind });
      return staff;
    } catch (error) {
      if (++this.failures >= 5) {
        this.failures = 0;
        this.blockedUntil = Date.now() + 30000;
      }
      throw error;
    }
  }
  register(input: {
    studentNo: string;
    name: string;
    phone?: string;
    reviewerId: string;
    bindPendingCard: boolean;
    scanToken?: string;
  }) {
    if (this.store.setupRequired()) throw new Error('請先完成工廠初始設定');
    const reviewer = this.store.actor(input.reviewerId);
    const uid = input.bindPendingCard ? this.pendingCard(input.scanToken) : null;
    if (
      this.store
        .members()
        .some((m) => m.studentNo.toUpperCase() === input.studentNo.trim().toUpperCase())
    )
      throw new Error('學號已存在，請先查詢學號並核對是否綁卡');
    this.store.db.transaction(() => {
      const memberId = this.store.saveMember(reviewer.id, {
        studentNo: input.studentNo,
        name: input.name,
        phone: input.phone,
      });
      if (uid) this.store.bindCard(reviewer.id, memberId, uid);
      this.store.audit('kiosk', 'kiosk.register', {
        memberId,
        reviewerId: reviewer.id,
        boundPendingCard: !!uid,
        confirmation: 'authenticated-reviewer',
      });
    })();
    this.dismissCard();
    return this.identify({ studentNo: input.studentNo });
  }
  bindPendingCard(reviewerId: string, scanToken: string) {
    if (!this.pendingStudentConfirmed) throw new Error('請先查詢並核對要綁定的學號');
    const member = this.current();
    const reviewer = this.store.actor(reviewerId);
    const uid = this.pendingCard(scanToken);
    this.store.bindCard(reviewer.id, member.id, uid);
    this.store.audit('kiosk', 'kiosk.card.bind', {
      memberId: member.id,
      reviewerId: reviewer.id,
      confirmation: 'authenticated-reviewer',
    });
    this.dismissCard();
  }
  checkout(input: Omit<Parameters<Store['checkout']>[1], 'memberId'> & { reviewerId: string }) {
    const member = this.current();
    const reviewer = this.store.actor(input.reviewerId);
    const result = this.store.checkout(reviewer.id, { ...input, memberId: member.id });
    this.store.audit('kiosk', 'kiosk.checkout', {
      loanId: result,
      reviewerId: reviewer.id,
      confirmation: 'authenticated-reviewer',
    });
    return result;
  }
  returnItems(input: Parameters<Store['returnItems']>[1] & { reviewerId: string }) {
    const member = this.current();
    const owned = new Set(
      this.store
        .loans()
        .filter((l) => l.memberId === member.id)
        .flatMap((l) => l.items.map((i) => i.id)),
    );
    if (input.items.some((i) => !owned.has(i.itemId))) throw new Error('只能歸還目前學生的工具');
    const reviewer = this.store.actor(input.reviewerId);
    this.store.returnItems(reviewer.id, input);
    this.store.audit('kiosk', 'kiosk.return', {
      memberId: member.id,
      reviewerId: reviewer.id,
      requestId: input.requestId,
      confirmation: 'authenticated-reviewer',
    });
  }
}
