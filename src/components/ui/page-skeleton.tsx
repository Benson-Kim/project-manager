/** Shared accessible loading skeletons for App Router loading.tsx routes (ARCH-06). */
export function PageSkeleton({ variant = "list" }: { variant?: "list" | "workspace" | "cards" }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="h-8 w-52 animate-pulse rounded-md bg-line/60" />
        <div className="h-9 w-32 animate-pulse rounded-md bg-line/50" />
      </div>

      {variant === "cards" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div
              key={i}
              className="h-32 animate-pulse rounded-lg border border-line bg-surface p-4"
            />
          ))}
        </div>
      ) : variant === "workspace" ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="h-96 animate-pulse rounded-lg border border-line bg-surface" />
          <div className="h-72 animate-pulse rounded-lg border border-line bg-surface" />
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-line bg-surface">
          <div className="h-11 border-b border-line bg-surface-raised/60" />
          <div className="divide-y divide-line">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5">
                <div className="h-4 w-2/5 animate-pulse rounded bg-line/60" />
                <div className="h-4 w-1/5 animate-pulse rounded bg-line/40" />
                <div className="ml-auto h-4 w-20 animate-pulse rounded bg-line/40" />
              </div>
            ))}
          </div>
        </div>
      )}
      <span className="sr-only">Loading</span>
    </div>
  );
}
