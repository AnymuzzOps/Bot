import { z } from 'zod'

const optionalText = z.string().trim().max(2000).optional().nullable()
const dateOrDateTime = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullish()
const assignedMemberId = z.string().uuid().optional().nullable()
const defaultedText = (fallback: string, max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => value || fallback)
const defaultedNumber = (fallback: number) =>
  z
    .union([z.coerce.number().nonnegative(), z.null()])
    .optional()
    .transform((value) => value ?? fallback)
const defaultedPositiveNumber = (fallback: number) =>
  z
    .union([z.coerce.number().positive(), z.null()])
    .optional()
    .transform((value) => value ?? fallback)

export const taskCreateSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: optionalText,
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  due_date: dateOrDateTime,
  status: z.enum(['pending', 'completed']).default('pending'),
  assigned_to_member_id: assignedMemberId,
})

export const shoppingCreateSchema = z.object({
  name: z.string().trim().min(1).max(240),
  quantity: defaultedPositiveNumber(1),
  unit: defaultedText('unidad', 50),
  category: defaultedText('general', 100),
  purchased: z.boolean().default(false),
})

export const inventoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(240),
  quantity: defaultedNumber(1),
  unit: defaultedText('unidad', 50),
  purchase_date: z.iso.date().optional().nullable(),
  expiration_date: z.iso.date().optional().nullable(),
  location: z
    .enum(['refrigerador', 'congelador', 'despensa', 'otro'])
    .optional()
    .nullable()
    .transform((value) => value || 'despensa'),
  category: defaultedText('general', 100),
  notes: optionalText,
})

export const financeCreateSchema = z.object({
  type: z.enum(['income', 'expense']),
  amount: z.coerce.number().positive(),
  category: defaultedText('general', 100),
  description: z.string().trim().max(500).optional().nullable(),
  transaction_date: z.iso.date(),
})

const recurringFrequency = z.enum(['daily', 'weekly', 'monthly', 'yearly', 'custom'])
export const recurringExpenseCreateSchema = z.object({
  name: z.string().trim().min(1).max(240),
  category: defaultedText('suscripcion', 100),
  amount: z.coerce.number().nonnegative(),
  currency: z
    .string()
    .trim()
    .min(1)
    .max(10)
    .transform((value) => value.toUpperCase())
    .default('CLP'),
  frequency: recurringFrequency.default('monthly'),
  billing_day: z.coerce.number().int().min(1).max(31).optional().nullable(),
  next_billing_date: z.string().date().optional().nullable(),
  start_date: z.string().date().optional().nullable(),
  end_date: z.string().date().optional().nullable(),
  payment_method: z.string().trim().max(120).optional().nullable(),
  notes: optionalText,
  is_active: z.boolean().default(true),
  auto_create_transaction: z.boolean().default(false),
  assigned_to_member_id: assignedMemberId,
})

export const memoryCreateSchema = z.object({
  key: z.string().trim().min(1).max(160),
  value: z.string().trim().min(1).max(4000),
  category: defaultedText('general', 100),
  importance: z.coerce.number().int().min(1).max(5).default(3),
  scope: z.enum(['shared', 'personal']).default('shared'),
})

export const profileUpdateSchema = z.object({
  full_name: z.string().trim().max(160).optional().nullable(),
  timezone: z.string().trim().max(100).optional(),
  currency: z
    .string()
    .trim()
    .regex(/^[a-zA-Z]{3}$/)
    .transform((value) => value.toUpperCase())
    .optional(),
  preferences: z.record(z.string(), z.unknown()).optional(),
})
const shiftTypes = ['morning', 'afternoon', 'closing', 'day_off', 'custom'] as const
const dateSchema = z.iso.date()
const timeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .optional()
  .nullable()

export const shiftCreateSchema = z.object({
  shift_date: dateSchema,
  shift_type: z.enum(shiftTypes),
  label: z.string().trim().min(1).max(80),
  start_time: timeSchema,
  end_time: timeSchema,
  color: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  is_day_off: z.boolean().default(false),
  assigned_to_member_id: z.string().uuid().optional().nullable(),
})

export const schemas = {
  tasks: taskCreateSchema,
  shopping: shoppingCreateSchema,
  inventory: inventoryCreateSchema,
  finances: financeCreateSchema,
  'recurring-expenses': recurringExpenseCreateSchema,
  memories: memoryCreateSchema,
  calendar: shiftCreateSchema,
  conversations: z.object({
    metadata: z.object({ speaker: z.string().max(60).optional() }).optional(),
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(100000),
  }),
}
