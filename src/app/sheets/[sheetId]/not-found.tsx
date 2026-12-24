import Link from 'next/link';
import { FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function SheetNotFound() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
      <FileSpreadsheet className="text-muted-foreground/60 size-8" aria-hidden="true" />
      <h1 className="text-foreground mt-3 text-sm font-medium">Sheet not found</h1>
      <p className="text-muted-foreground mt-1 text-xs">
        This sheet may have been deleted or moved.
      </p>
      <Button asChild size="sm" variant="outline" className="mt-4">
        <Link href="/">Back to workspace</Link>
      </Button>
    </div>
  );
}
