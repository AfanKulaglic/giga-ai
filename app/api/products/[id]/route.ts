import { requireAuth } from '@/lib/api/auth';
import { ApiError, jsonError, ok } from '@/lib/api/errors';
import { additionalFieldsSchema } from '@/lib/api/schemas';
import { getStore } from '@/lib/store';
import type { AdditionalProductField } from '@/lib/domain/types';
import { deliveryForWeight } from '@/lib/domain/weightDelivery';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth(req);
    const { id } = await params;
    const store = getStore();
    const product = await store.getProduct(id);
    if (!product) throw new ApiError(404, 'Proizvod nije pronađen.', 'product_not_found');
    const additional = await store.getProductAdditional(id);
    const settings = await store.getSettings(auth.userId);
    // Dostava uz proizvod, izracunata iz tezine po tabeli (R32/R34).
    const delivery = deliveryForWeight(additional?.weightKg ?? null, settings.calculator);
    return ok({ product, additional, delivery });
  } catch (err) {
    return jsonError(err);
  }
}
