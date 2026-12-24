import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { WorkspaceTree } from '@/components/layout/sidebar/workspace-tree';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';
import './globals.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'ProjectSheet',
  description: 'Local-first project tracking with Grid, Gantt, and Kanban views.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const tree = getWorkspaceTree();

  return (
    <html lang="en">
      <body className="bg-background text-foreground font-sans text-sm antialiased">
        <TooltipProvider delayDuration={300}>
          <AppShell sidebar={<WorkspaceTree tree={tree} />}>{children}</AppShell>
          <Toaster position="bottom-right" />
        </TooltipProvider>
      </body>
    </html>
  );
}
