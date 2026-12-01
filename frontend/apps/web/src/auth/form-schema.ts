import { z } from 'zod';
import { accountDisplayNameSchema, iamUsernameSchema } from '@neocloud/surface/identity';

export type AuthFormValues = {
  name: string;
  email: string;
  password: string;
  confirmation: string;
};
export function createAuthSchema(register: boolean, acceptsUsername: boolean) {
  const email = z.email().max(254);
  return z
    .object({
      name: register ? accountDisplayNameSchema : z.string(),
      email: z
        .string()
        .trim()
        .pipe(acceptsUsername && !register ? z.union([email, iamUsernameSchema]) : email),
      password: z
        .string()
        .min(1)
        .refine((value) => Array.from(value).length <= 128),
      confirmation: z.string(),
    })
    .refine((values) => !register || values.password === values.confirmation, {
      path: ['confirmation'],
    });
}
