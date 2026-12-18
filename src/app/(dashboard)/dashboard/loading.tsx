import { Bone, HeadingSkeleton, LoadingRegion } from '@/components/ui/LoadingSkeleton';

/** Dashboard placeholder: stat row, chart and pipeline, then the two recent lists. */
export default function DashboardLoading() {
  return (
    <LoadingRegion label="Loading dashboard…">
      <HeadingSkeleton />
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="widget">
            <Bone className="h-4 w-24" />
            <Bone className="mt-4 h-8 w-16" />
            <Bone className="mt-2 h-3 w-28" />
          </div>
        ))}
      </section>
      <section className="grid gap-3 lg:grid-cols-3">
        <div className="widget lg:col-span-2">
          <Bone className="h-4 w-40" />
          <Bone className="mt-4 h-8 w-12" />
          <div className="mt-6 flex h-32 items-end gap-1.5">
            {[30, 45, 20, 60, 35, 50, 25, 70, 40, 55, 30, 65, 45, 80].map((h, i) => (
              <Bone key={i} className="flex-1 rounded-md" style={{ height: `${h}%` }} />
            ))}
          </div>
        </div>
        <div className="widget">
          <Bone className="h-4 w-20" />
          <div className="mt-5 space-y-5">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="space-y-2">
                <Bone className="h-3 w-full" />
                <Bone className="h-2 w-full rounded-full" />
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="grid gap-3 lg:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="widget">
            <Bone className="h-4 w-32" />
            <div className="mt-4 space-y-4">
              {Array.from({ length: 3 }, (_, j) => (
                <div key={j} className="flex items-center gap-3">
                  <Bone className="h-11 w-11 shrink-0 rounded-xl" />
                  <div className="flex-1 space-y-2">
                    <Bone className="h-4 w-3/4" />
                    <Bone className="h-3 w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
    </LoadingRegion>
  );
}
