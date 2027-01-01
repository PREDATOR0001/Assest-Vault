export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1440px] animate-pulse space-y-4 px-4 py-6 md:px-6">
      <div className="h-7 w-48 rounded-md bg-muted" />
      <div className="h-4 w-72 max-w-full rounded bg-muted/70" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="h-[104px] rounded-xl border border-border bg-card" />
        <div className="h-[104px] rounded-xl border border-border bg-card" />
        <div className="h-[104px] rounded-xl border border-border bg-card" />
        <div className="h-[104px] rounded-xl border border-border bg-card" />
      </div>
    </div>
  );
}
