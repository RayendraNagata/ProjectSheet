export default function SheetLoading() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-border flex h-11 shrink-0 items-center border-b px-4">
        <div className="bg-muted h-4 w-48 animate-pulse rounded" />
      </div>
      <div className="text-muted-foreground flex flex-1 items-center justify-center p-6 text-xs">
        Loading sheet…
      </div>
    </div>
  );
}
