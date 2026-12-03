import { z } from 'zod';

const requiredText = (label: string, max: number) =>
  z.string().trim().min(1, `${label}不可空白`).max(max, `${label}最多 ${max} 字`);
const recordId = requiredText('資料編號', 100);
const optionalText = (max: number) => z.string().max(max).optional();
const password = z.string().min(8, '密碼至少 8 字').max(128, '密碼最多 128 字');
const count = z.number().int().min(1).max(99999);
export const tileSchema = z
  .object({
    id: recordId,
    title: requiredText('圖塊標題', 50),
    subtitle: z.string().max(500),
    kind: z.enum(['internal', 'url', 'file', 'notice']),
    target: z.string().max(2000),
    icon: z.string().max(50),
    color: z.enum(['mint', 'blue', 'violet', 'amber']),
    enabled: z.boolean(),
    order: z.number().int().min(0).max(9999),
  })
  .strict()
  .superRefine((tile, context) => {
    if (
      tile.kind === 'internal' &&
      ![
        'home',
        'checkout',
        'returns',
        'members',
        'tools',
        'history',
        'dashboard',
        'settings',
      ].includes(tile.target)
    )
      context.addIssue({ code: 'custom', message: '無效的系統功能', path: ['target'] });
    if (tile.kind === 'url') {
      try {
        const url = new URL(tile.target);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
          throw new Error();
      } catch {
        context.addIssue({
          code: 'custom',
          message: '只接受不含帳密的 HTTP／HTTPS 網址',
          path: ['target'],
        });
      }
    }
    if (tile.kind === 'file' && !tile.target.trim())
      context.addIssue({ code: 'custom', message: '請選擇文件', path: ['target'] });
  });
export const tilesSchema = z
  .array(tileSchema)
  .max(100)
  .refine(
    (tiles) => new Set(tiles.map((tile) => tile.id)).size === tiles.length,
    '圖塊編號不可重複',
  );
export const settingsSchema = z
  .object({
    title: requiredText('工廠名稱', 100).optional(),
    subtitle: z.string().max(100).optional(),
    announcement: z.string().max(2000).optional(),
    showSuccessJokes: z.enum(['false', 'true']).optional(),
    successJokes: z.array(z.string().max(2000)).max(100).optional(),
    tiles: tilesSchema.optional(),
    readerPort: z.string().max(100).optional(),
    readerBaud: z.enum(['9600', '19200', '38400', '57600', '115200']).optional(),
    textScale: z.enum(['100', '110', '125', '150']).optional(),
  })
  .strict();

const reviewFields = {
  reviewId: recordId,
  approval: z.discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('account'),
        name: requiredText('助教帳號', 50),
        password: z.string().min(1).max(128),
      })
      .strict(),
    z.object({ kind: z.literal('card'), token: recordId }).strict(),
  ]),
};
const requestSchemas: Record<string, z.ZodType> = {
  'kiosk.review.begin': z
    .object({
      operation: z.enum(['register', 'card.bind', 'checkout', 'return']),
      draft: z.record(z.string(), z.unknown()),
    })
    .strict(),
  'kiosk.register': z
    .object({
      studentNo: requiredText('完整學號', 40),
      name: requiredText('姓名', 80),
      phone: optionalText(40),
      ...reviewFields,
      bindPendingCard: z.boolean(),
      scanToken: recordId.optional(),
    })
    .strict(),
  'kiosk.card.bind': z.object({ ...reviewFields, scanToken: recordId }).strict(),
  'kiosk.identify': z.union([
    z.object({ studentNo: requiredText('完整學號', 40) }).strict(),
    z.object({ uid: requiredText('UID', 64) }).strict(),
  ]),
  'kiosk.checkout': z
    .object({
      ...reviewFields,
      items: z.array(z.object({ toolId: recordId, quantity: count }).strict()).max(100),
      manualItems: z
        .array(z.object({ name: requiredText('手動項目名稱', 100), quantity: count }).strict())
        .max(100)
        .optional(),
      dueAt: z.string().max(50).optional(),
      note: optionalText(1000),
      requestId: requiredText('請求編號', 100),
    })
    .strict(),
  'kiosk.return': z
    .object({
      ...reviewFields,
      items: z
        .array(z.object({ itemId: recordId, quantity: count }).strict())
        .min(1)
        .max(100),
      note: optionalText(1000),
      requestId: requiredText('請求編號', 100),
    })
    .strict(),
  setup: z.object({ name: requiredText('管理員名稱', 50), password }).strict(),
  login: z
    .object({ name: requiredText('帳號', 50), password: z.string().min(1).max(128) })
    .strict(),
  'member.save': z
    .object({
      id: recordId.optional(),
      studentNo: requiredText('學號', 40),
      name: requiredText('姓名', 80),
      phone: optionalText(40),
      department: optionalText(80),
      enabled: z.boolean().optional(),
    })
    .strict(),
  'card.bind': z.object({ memberId: recordId, uid: requiredText('UID', 64) }).strict(),
  'staff.card.bind': z.object({ staffId: recordId, uid: requiredText('UID', 64) }).strict(),
  'staff.card.revoke': z.object({ uid: requiredText('UID', 64) }).strict(),
  'card.revoke': z.object({ uid: requiredText('UID', 64) }).strict(),
  'card.lookup': z.object({ uid: requiredText('UID', 64) }).strict(),
  'tool.save': z
    .object({
      id: recordId.optional(),
      name: requiredText('工具名稱', 100),
      category: requiredText('分類', 50),
      total: z.number().int().min(0).max(99999),
      valuable: z.boolean().optional(),
      quick: z.boolean().optional(),
      enabled: z.boolean().optional(),
      note: optionalText(500),
    })
    .strict(),
  'loan.checkout': z
    .object({
      memberId: recordId,
      items: z.array(z.object({ toolId: recordId, quantity: count }).strict()).max(100),
      manualItems: z
        .array(z.object({ name: requiredText('手動項目名稱', 100), quantity: count }).strict())
        .max(100)
        .optional(),
      dueAt: z.string().max(50).optional(),
      note: optionalText(1000),
      requestId: requiredText('請求編號', 100),
    })
    .strict(),
  'loan.return': z
    .object({
      items: z
        .array(z.object({ itemId: recordId, quantity: count }).strict())
        .min(1)
        .max(100),
      note: optionalText(1000),
      requestId: requiredText('請求編號', 100),
    })
    .strict(),
  'staff.save': z
    .object({
      id: recordId.optional(),
      name: requiredText('帳號名稱', 50),
      password: z.union([z.literal(''), password]).optional(),
      role: z.enum(['admin', 'assistant']),
      enabled: z.boolean(),
    })
    .strict(),
  'settings.save': settingsSchema,
  'settings.legacyJokes': z.undefined(),
  'tile.open': z.object({ id: recordId }).strict(),
  archive: z.undefined(),
  'login.card.begin': z.undefined(),
  'login.card.cancel': z.object({ challengeId: recordId }).strict(),
  'login.card.complete': z.object({ challengeId: recordId, token: recordId }).strict(),
  export: z.object({ kind: z.enum(['members', 'loans', 'returns', 'legacy']) }).strict(),
  'test.scan': z.object({ uid: requiredText('UID', 64) }).strict(),
};

export function validateRequest(action: string, input: unknown): any {
  const schema = requestSchemas[action];
  if (!schema) return input;
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      `資料格式不正確：${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.')} ${issue.message}`)
        .join('；')}`,
    );
  return parsed.data;
}
