import { z } from 'zod';
import { menuSchema } from '@neocloud/surface/administration';
import { createJsonClient } from '../api/json-client';

const response = z.object({ items: z.array(menuSchema) });
export async function loadNavigation(base: string, signal: AbortSignal) {
  return response.parse(await createJsonClient(base)('/navigation', { signal }));
}
