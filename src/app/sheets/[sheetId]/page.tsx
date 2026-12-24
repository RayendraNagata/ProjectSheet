import { notFound } from 'next/navigation';
import { SheetView } from '@/components/sheet/sheet-view';
import { loadBundle } from '@/lib/db/repositories/sheet-repo';

export const dynamic = 'force-dynamic';

export default async function SheetPage({
  params,
}: {
  params: Promise<{ sheetId: string }>;
}) {
  const { sheetId } = await params;
  const bundle = loadBundle(sheetId);
  if (!bundle) {
    notFound();
  }

  return <SheetView bundle={bundle} />;
}
