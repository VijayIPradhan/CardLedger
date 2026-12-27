import { z } from 'zod';

const MAX_MONEY = 9_999_999_999.99;

export const MoneySchema = z.number().finite().positive().max(MAX_MONEY);
export const NonNegativeMoneySchema = z.number().finite().nonnegative().max(MAX_MONEY);

function isValidCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export const ISODateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD')
  .refine(isValidCalendarDate, 'Invalid calendar date');

export const NetworkSchema = z.enum(['Visa', 'Mastercard', 'RuPay', 'Amex']);
export const RelationshipSchema = z.enum(['me', 'friend']);
export const TransactionSourceSchema = z.enum(['sms', 'manual']);
export const TransactionTypeSchema = z.enum(['spend', 'payment', 'bill_payment', 'refund']);

export const CreateCardSchema = z.object({
  last4: z.string().regex(/^\d{4}$/, 'Must be exactly 4 digits'),
  network: NetworkSchema,
  bank: z.string().trim().min(1).max(100),
  nickname: z.string().trim().min(1).max(100),
  billing_cycle_day: z.number().int().min(1).max(28),
  payment_due_day: z.number().int().min(1).max(28),
  credit_limit: MoneySchema,
  palette: z.any().nullable().optional(),
  bin: z
    .string()
    .regex(/^\d{6}$/)
    .nullable()
    .optional(),
  variant: z.string().max(100).nullable().optional(),
  shared_limit_with: z.string().uuid().nullable().optional(),
  rewards_schema: z.any().nullable().optional(),
});

export const UpdateCardSchema = CreateCardSchema.partial();

export const CreateHolderSchema = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().min(10).max(15),
  relationship: RelationshipSchema,
});

export const UpdateHolderSchema = CreateHolderSchema.partial();

export const CreateAssignmentSchema = z.object({
  card_id: z.string().uuid(),
  holder_id: z.string().uuid(),
  handed_over_date: ISODateSchema,
});

export const UpdateAssignmentSchema = CreateAssignmentSchema.extend({
  returned_date: ISODateSchema.nullable(),
}).partial();

export const CreateTransactionSchema = z.object({
  card_id: z.string().uuid(),
  amount: MoneySchema,
  merchant: z.string().trim().min(1).max(200),
  txn_date: ISODateSchema,
  source: TransactionSourceSchema,
  type: TransactionTypeSchema.default('spend'),
  is_paid: z.boolean().default(false),
  holder_id_at_time: z.string().uuid().optional(),
  funded_by_holder_id: z.string().uuid().optional(),
  linked_transaction_id: z.string().uuid().optional(),
  parent_payment_id: z.string().uuid().optional(),
  raw_sms_encrypted: z.string().max(2000).nullable().optional(),
  dedupe_hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .nullable()
    .optional(),
  category: z.string().max(100).optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  original_currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  original_amount: MoneySchema.optional(),
  forex_markup_fee: NonNegativeMoneySchema.optional(),
});

export const UpdateTransactionSchema = z.object({
  amount: MoneySchema.optional(),
  merchant: z.string().trim().min(1).max(200).optional(),
  txn_date: ISODateSchema.optional(),
  type: TransactionTypeSchema.optional(),
  is_paid: z.boolean().optional(),
  holder_id_at_time: z.string().uuid().optional(),
  category: z.string().max(100).optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  linked_transaction_id: z.string().uuid().nullable().optional(),
  original_amount: MoneySchema.optional(),
  forex_markup_fee: NonNegativeMoneySchema.optional(),
});

export const LoginSchema = z.object({
  username: z.string().trim().min(1).max(255),
  password: z.string().min(8).max(128),
});

export const GoogleLoginSchema = z.object({
  idToken: z.string().min(1).max(4096),
});

export const CreatePaymentSchema = z.object({
  holder_id: z.string().uuid(),
  transaction_id: z.string().uuid().optional().nullable(),
  amount: MoneySchema,
  payment_date: ISODateSchema,
  notes: z.string().max(200).optional().nullable(),
});

export const UpdatePaymentSchema = CreatePaymentSchema.partial();

const CardPaymentAllocationSchema = z.object({
  transaction_id: z.string().uuid(),
  amount: MoneySchema,
});

/**
 * One payment to a card's bank (POST /card-payments). Say how it applies to spend with either
 * explicit `allocations`, or `transaction_ids` for the server to fill in order. Neither: the
 * whole payment is unallocated.
 */
export const CreateCardPaymentSchema = z
  .object({
    card_id: z.string().uuid(),
    amount: MoneySchema,
    payment_date: ISODateSchema,
    funded_by_holder_id: z.string().uuid().optional(),
    notes: z.string().max(200).optional(),
    allocations: z.array(CardPaymentAllocationSchema).max(200).optional(),
    transaction_ids: z.array(z.string().uuid()).max(200).optional(),
  })
  .refine((p) => !(p.allocations && p.transaction_ids), {
    message: 'Send allocations or transaction_ids, not both',
  });

/**
 * PATCH /card-payments/:id. `allocations` or `transaction_ids`, when sent, replaces the whole
 * set; an empty array leaves the payment unallocated.
 */
export const UpdateCardPaymentSchema = z
  .object({
    amount: MoneySchema.optional(),
    payment_date: ISODateSchema.optional(),
    funded_by_holder_id: z.string().uuid().optional(),
    notes: z.string().max(200).optional(),
    allocations: z.array(CardPaymentAllocationSchema).max(200).optional(),
    transaction_ids: z.array(z.string().uuid()).max(200).optional(),
  })
  .refine((p) => !(p.allocations && p.transaction_ids), {
    message: 'Send allocations or transaction_ids, not both',
  });

export type CreateCardPaymentInput = z.infer<typeof CreateCardPaymentSchema>;
export type UpdateCardPaymentInput = z.infer<typeof UpdateCardPaymentSchema>;

export const CreateBudgetSchema = z.object({
  category: z.string().trim().min(1).max(100),
  limit_amount: MoneySchema,
});

export const UpdateBudgetSchema = CreateBudgetSchema.partial();

export const BankVariantMetadataSchema = z.object({
  banks: z.array(
    z.object({
      name: z.string().max(100),
      variants: z.array(z.string().max(100)),
    }),
  ),
});

export type BankVariantMetadata = z.infer<typeof BankVariantMetadataSchema>;

export const DetectPaletteSchema = z.object({
  bank: z.string().trim().min(1).max(100),
  network: z.string().max(40).optional(),
  variant: z.string().max(100).optional(),
});
export type DetectPaletteDto = z.infer<typeof DetectPaletteSchema>;

export const PaletteSchema = z.object({
  identified_card: z.string().max(200).optional(),
  confidence: z.number().finite().min(0).max(1).optional(),
  primary_hex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  secondary_hex: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  accent_hex: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  background_type: z.string().max(40).optional(),
  gradient_direction: z.string().max(40).optional(),
  svg: z.string().max(0).optional(),
});
export type PaletteDto = z.infer<typeof PaletteSchema>;
