import { ConvexError } from 'convex/values';
import { getConvexClient } from '$lib/convex/client';
import { cacao } from '$lib/stores/cacaoStore.svelte';
import type { PurchaseRequest } from '$lib/types';
import type { Id } from '../../../../convex/_generated/dataModel';

export { api } from '../../../../convex/_generated/api';
export type { Id } from '../../../../convex/_generated/dataModel';

export function ref(r: PurchaseRequest) {
  return { id: r._id as Id<'purchaseRequests'>, version: r.version };
}

export async function save(
  work: (client: NonNullable<ReturnType<typeof getConvexClient>>) => Promise<unknown>,
  message: string
): Promise<string> {
  const client = getConvexClient();
  if (!client) return 'Connect to Cacao to save changes.';
  try {
    await work(client);
    cacao.showToast(message);
    return '';
  } catch (e) {
    return e instanceof ConvexError ? String(e.data) : 'Could not save. Check your connection and try again.';
  }
}
