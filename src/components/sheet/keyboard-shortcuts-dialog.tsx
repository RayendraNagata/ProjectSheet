'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  formatModShortcut,
  formatRedoShortcut,
  useIsMacPlatform,
} from './keyboard-shortcuts';

interface ShortcutEntry {
  keys: readonly string[];
  label: string;
}

interface ShortcutSection {
  title: string;
  items: readonly ShortcutEntry[];
}

export interface KeyboardShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function KeyboardShortcutsDialog({
  open,
  onOpenChange,
}: KeyboardShortcutsDialogProps) {
  const isMac = useIsMacPlatform();
  const mod = (key: string) => formatModShortcut(key, isMac);

  const sections: readonly ShortcutSection[] = [
    {
      title: 'Navigation & editing',
      items: [
        { keys: ['↑', '↓', '←', '→'], label: 'Move between cells' },
        { keys: ['Tab', 'Shift+Tab'], label: 'Next / previous cell' },
        { keys: ['Enter', 'F2'], label: 'Edit active cell' },
        { keys: ['Esc'], label: 'Cancel edit or close menu' },
        { keys: ['Space'], label: 'Toggle checkbox cell' },
        { keys: ['Delete'], label: 'Clear cell value' },
        { keys: ['Shift+Space'], label: 'Open row details drawer' },
      ],
    },
    {
      title: 'Rows & hierarchy',
      items: [
        { keys: [mod('Enter')], label: 'Insert row below' },
        { keys: [mod(']')], label: 'Indent row(s)' },
        { keys: [mod('[')], label: 'Outdent row(s)' },
      ],
    },
    {
      title: 'Gantt timeline',
      items: [
        { keys: ['Tab'], label: 'Focus timeline bar or dependency arrow' },
        { keys: ['Enter'], label: 'Open details (bar) or select (arrow)' },
        { keys: ['Space'], label: 'Select bar or dependency arrow' },
        { keys: ['Delete'], label: 'Remove selected dependency arrow' },
        { keys: ['Esc'], label: 'Cancel drag/link or clear selection' },
      ],
    },
    {
      title: 'Sheet & history',
      items: [
        { keys: [mod('F')], label: 'Focus search' },
        { keys: [mod('Z')], label: 'Undo' },
        { keys: [formatRedoShortcut(isMac)], label: 'Redo' },
        { keys: ['?'], label: 'Open keyboard shortcuts' },
      ],
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Quick keys for navigating the grid, hierarchy, and Gantt timeline.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-1 sm:grid-cols-2">
          {sections.map((section) => (
            <section key={section.title} className="space-y-2">
              <h3 className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
                {section.title}
              </h3>
              <ul className="space-y-1.5">
                {section.items.map((item) => (
                  <li
                    key={item.label}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-foreground/90">{item.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((key) => (
                        <kbd
                          key={key}
                          className="border-border bg-muted text-foreground inline-flex min-w-5 items-center justify-center rounded border px-1.5 py-0.5 font-sans text-[11px] font-medium whitespace-nowrap"
                        >
                          {key}
                        </kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
