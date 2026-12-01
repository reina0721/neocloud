import { z } from 'zod';
import { createUserSchema, emailSchema } from './model';

export function createProfileEditorSchema(existingUsername: string | undefined) {
  return createUserSchema.extend({
    email: existingUsername
      ? z
          .string()
          .trim()
          .pipe(z.union([emailSchema, z.literal(existingUsername)]))
      : emailSchema,
    password: z.literal(''),
  });
}
