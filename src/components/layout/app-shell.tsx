'use client';

import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Menu, PanelLeftClose, PanelLeftOpen, Table2 } from 'lucide-react';
import {
  subscribeMediaQuery,
  useIsDesktopSidebarViewport,
} from '@/components/sheet/use-media-query';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SIDEBAR_DESKTOP_MEDIA_QUERY } from '@/lib/sheet/responsive-view';

interface AppShellProps {
  sidebar?: ReactNode;
  children: ReactNode;
}

export function AppShell({ sidebar, children }: AppShellProps) {
  const pathname = usePathname();
  const isDesktopSidebar = useIsDesktopSidebarViewport();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);

  const isMobileDrawerOpen = !isDesktopSidebar && mobileOpenPath === pathname;

  useEffect(() => {
    return subscribeMediaQuery(SIDEBAR_DESKTOP_MEDIA_QUERY, (matches) => {
      if (matches) {
        setMobileOpenPath(null);
      }
    });
  }, []);

  const handleMobileDrawerClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('a[href]')) {
      setMobileOpenPath(null);
    }
  };

  const sidebarContent = sidebar ?? null;

  return (
    <div className="bg-background text-foreground flex h-screen w-full overflow-hidden">
      <a
        href="#main-content"
        className="bg-background text-foreground ring-ring sr-only fixed top-2 left-2 z-50 rounded-md px-3 py-1.5 text-xs font-medium shadow-md ring-2 focus:not-sr-only focus:outline-none"
      >
        Skip to main content
      </a>
      <aside
        aria-label="Workspace navigation"
        className={
          collapsed
            ? 'border-border bg-muted/30 hidden w-11 shrink-0 flex-col border-r md:flex'
            : 'border-border bg-muted/30 hidden w-60 shrink-0 flex-col border-r md:flex'
        }
      >
        {collapsed ? (
          <div className="border-border flex h-11 w-full shrink-0 items-center justify-center border-b">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setCollapsed(false)}
                  aria-label="Expand sidebar"
                >
                  <PanelLeftOpen className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">Expand sidebar</TooltipContent>
            </Tooltip>
          </div>
        ) : (
          <>
            <div className="border-border flex h-11 shrink-0 items-center justify-between border-b px-3">
              <div className="flex min-w-0 items-center gap-2">
                <Table2 className="text-foreground/80 size-4 shrink-0" />
                <span className="truncate text-sm font-semibold tracking-tight">ProjectSheet</span>
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setCollapsed(true)}
                    aria-label="Collapse sidebar"
                  >
                    <PanelLeftClose className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">Collapse sidebar</TooltipContent>
              </Tooltip>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {isDesktopSidebar ? sidebarContent : null}
            </div>
          </>
        )}
      </aside>

      <div className="bg-background flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mobile-only top bar; desktop pages own the single compact top bar to avoid double headers. */}
        <header className="border-border bg-background flex h-11 shrink-0 items-center gap-2 border-b px-3 md:hidden">
          <Sheet
            open={isMobileDrawerOpen}
            onOpenChange={(open) => setMobileOpenPath(open ? pathname : null)}
          >
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Open workspace navigation">
                <Menu className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="left"
              className="bg-muted/30 gap-0 p-0 data-[side=left]:w-64 data-[side=left]:max-w-[85vw]"
            >
              <SheetHeader className="border-border flex h-11 shrink-0 flex-row items-center gap-2 border-b py-0 pr-10 pl-3">
                <Table2 className="text-foreground/80 size-4 shrink-0" />
                <SheetTitle className="text-sm font-semibold tracking-tight">
                  ProjectSheet
                </SheetTitle>
                <SheetDescription className="sr-only">
                  Workspace folders and sheets navigation
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto p-2" onClick={handleMobileDrawerClick}>
                {isMobileDrawerOpen ? sidebarContent : null}
              </div>
            </SheetContent>
          </Sheet>
          <span className="truncate text-sm font-semibold tracking-tight">ProjectSheet</span>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex min-h-0 flex-1 flex-col overflow-hidden focus:outline-none"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
