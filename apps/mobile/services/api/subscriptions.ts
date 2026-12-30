import { z } from 'zod';
import { api } from './client';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const subscriptions = z.object({
  data: z.array(z.object({ id: z.string().uuid(), vehicle_number: z.string(), billing_start: date, billing_due: date })),
  nextCursor: z.string().uuid().nullable(),
});
export async function getSubscriptions(signal?: AbortSignal) {
  const vehicles: z.infer<typeof subscriptions>['data'] = [];
  let cursor: string | null = null;
  do {
    const response = await api.get('/mobile/vehicle-subscriptions', { params: { cursor }, signal });
    const page = subscriptions.parse(response.data);
    vehicles.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return vehicles;
}
