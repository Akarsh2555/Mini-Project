import { z } from 'zod';

export const experimentIdSchema = z.enum(['cutoff-frequency', 'klystron-tuning', 'waveguide-measurement', 'swr-reflection', 'smith-impedance']);
export type ExperimentId = z.infer<typeof experimentIdSchema>;
export const profileSchema = z.enum(['ideal', 'realistic']);
export const gradeSchema = z.enum(['gold', 'pass', 'fail']);
export type Grade = z.infer<typeof gradeSchema>;

const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
export const seedSchema = z.string().max(20).regex(/^(0|-?[1-9][0-9]*)$/)
  .refine((value) => {
    try {
      const seed = BigInt(value);
      return seed >= INT64_MIN && seed <= INT64_MAX;
    } catch {
      return false;
    }
  }, 'Seed must be signed 64-bit decimal text.');

export const tokenSchema = z.string().min(1).max(128);
const componentSchema = z.object({ id: tokenSchema });
const linkSchema = z.strictObject({ from: tokenSchema, to: tokenSchema, bolted: z.boolean() });
const controlSchema = z.strictObject({ type: z.literal('control'), id: tokenSchema, value: z.union([z.number(), z.boolean()]) });
const recordSchema = z.strictObject({ type: z.literal('record'), key: tokenSchema });

/** An intent never includes a computed reading or a final verdict. */
export const runActionSchema = z.discriminatedUnion('type', [
  controlSchema,
  z.strictObject({ type: z.literal('place'), components: z.array(componentSchema).max(100) }),
  z.strictObject({ type: z.literal('link'), links: z.array(linkSchema).max(100) }),
  z.strictObject({ type: z.literal('recordFrequency') }),
  z.strictObject({ type: z.literal('recordMinimum') }),
  recordSchema,
]);
export type RunAction = z.infer<typeof runActionSchema>;
export const actionBatchSchema = z.strictObject({
  baseRevision: z.int().nonnegative(),
  actions: z.array(runActionSchema).min(1).max(100),
});

const answer = z.number().min(Number.EPSILON).max(Number.MAX_SAFE_INTEGER);
export const cutoffAnswersSchema = z.strictObject({ f_Hz: answer, lambdaG_m: answer, fc_Hz: answer });
export const practicalAnswersSchema = z.record(tokenSchema, z.number())
  .refine((values) => Object.keys(values).length <= 16, 'Too many calculation answers.');
export const submitAnswersSchema = z.union([cutoffAnswersSchema, practicalAnswersSchema]);
export type SubmitAnswers = z.infer<typeof submitAnswersSchema>;

/** Historical event validators accept only fields that can affect engine replay. */
const cutoffEventBase = { seq: z.int().nonnegative(), t: z.number().nonnegative() };
const placedSchema = z.object({
  id: tokenSchema,
  kind: z.enum(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short', 'matchedLoad']),
});
export const cutoffEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('place'), components: z.array(placedSchema), ...cutoffEventBase }),
  z.object({ type: z.literal('link'), links: z.array(linkSchema), ...cutoffEventBase }),
  controlSchema.extend(cutoffEventBase),
  z.object({ type: z.literal('recordFrequency'), drum_mm: z.number(), f_user_Hz: z.number(), ...cutoffEventBase }),
  z.object({ type: z.literal('recordMinimum'), x_mm: z.number(), ...cutoffEventBase }),
  cutoffAnswersSchema.extend({ type: z.literal('submit'), ...cutoffEventBase }),
]);
export const practicalEventSchema = z.discriminatedUnion('type', [
  controlSchema.extend({ value: z.number() }),
  recordSchema,
  z.strictObject({ type: z.literal('reset') }),
]);
