import { requireAuth } from '@/lib/api/auth';
import { jsonError, ok } from '@/lib/api/errors';
import { getStore } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Bilježi da je agent otvorio proizvod. Na osnovu ovoga se u tabu Proizvodi
 * podrazumijevano prikazuju proizvodi koje najčešće otvarate.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAuth(req);
    const { id } = await params;
    await getStore().incrementProductView(id);
    return ok({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
