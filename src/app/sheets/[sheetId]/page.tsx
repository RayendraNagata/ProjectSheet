import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { SheetView } from '@/components/sheet/sheet-view';
import { loadBundle } from '@/lib/db/repositories/sheet-repo';

export const dynamic = 'force-dynamic';

const getCachedBundle = cache((sheetId: string) => loadBundle(sheetId));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ sheetId: string }>;
}): Promise<Metadata> {
  const { sheetId } = await params;
  const bundle = getCachedBundle(sheetId);
  return {
    title: bundle ? `${bundle.sheet.name} — ProjectSheet` : 'ProjectSheet',
  };
}

export default async function SheetPage({
  params,
}: {
  params: Promise<{ sheetId: string }>;
}) {
  const { sheetId } = await params;
  const bundle = getCachedBundle(sheetId);
  if (!bundle) {
    notFound();
  }

  return <SheetView bundle={bundle} />;
}
