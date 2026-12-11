import { z } from 'zod';

const fraction = z.number().min(0).max(1);
const fieldId = z.string().min(1).max(64);

export const browserHandoffInput = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('mouse'),
      event: z.enum(['move', 'down', 'up']),
      x: fraction,
      y: fraction,
      button: z.enum(['left', 'middle', 'right']).optional(),
      size: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('wheel'),
      deltaX: z.number().int(),
      deltaY: z.number().int(),
    })
    .strict(),
  z
    .object({ type: z.literal('text'), text: z.string().min(1), field: fieldId.optional() })
    .strict(),
  z.object({ type: z.literal('copy') }).strict(),
  z
    .object({
      type: z.literal('key'),
      key: z.string().regex(/^[A-Za-z0-9+]+$/),
      field: fieldId.optional(),
    })
    .strict(),
  z
    .object({ type: z.literal('choose'), value: z.string().max(200), field: fieldId.optional() })
    .strict(),
  z
    .object({
      type: z.literal('code'),
      text: z.string().regex(/^[0-9A-Za-z]{0,12}$/),
      field: fieldId.optional(),
    })
    .strict(),
]);

export const browserHandoffScreen = z
  .object({
    width: z.coerce.number().int().min(240).max(600),
    height: z.coerce.number().int().min(240).max(1400),
  })
  .strict();

export const browserHandoffInputs = z.array(browserHandoffInput).min(1);

const box = z.tuple([fraction, fraction, fraction, fraction]);

export const browserHandoffField = z
  .object({
    id: fieldId,
    kind: z.enum(['text', 'password', 'code', 'email', 'tel', 'numeric', 'url', 'select', 'date']),
    label: z.string().max(80),
    host: z.string().max(253),
    value: z.string().max(4096),
    truncated: z.literal(true).optional(),
    box: box.optional(),
    multiline: z.literal(true).optional(),
    digits: z.literal(true).optional(),
    masked: z.literal(true).optional(),
    row: z.literal(true).optional(),
    length: z.number().int().min(2).max(12).optional(),
    options: z
      .array(
        z
          .object({
            value: z.string().max(200),
            label: z.string().max(120),
            disabled: z.literal(true).optional(),
          })
          .strict(),
      )
      .max(1000)
      .optional(),
    inputType: z.enum(['date', 'time', 'datetime-local', 'month', 'week']).optional(),
    min: z.string().max(40).optional(),
    max: z.string().max(40).optional(),
  })
  .strict()
  .refine((field) => !['password', 'code'].includes(field.kind) || field.value === '');

export const browserHandoffPage = z
  .object({
    focus: browserHandoffField.nullable(),
    fields: z.array(box).max(300),
    taps: z.number().int().min(1).optional(),
    typed: z.number().int().min(1).optional(),
  })
  .strict();

export type BrowserHandoffInput = z.infer<typeof browserHandoffInput>;
export type BrowserHandoffField = z.infer<typeof browserHandoffField>;
export type BrowserHandoffPage = z.infer<typeof browserHandoffPage>;
