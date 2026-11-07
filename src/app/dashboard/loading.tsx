// Shown instantly while any dashboard page renders on the server, so
// navigation gives immediate feedback instead of looking frozen. The
// sidebar/header (dashboard layout) stays in place around it.
export default function DashboardLoading() {
  return (
    <div className="animate-pulse space-y-4" aria-busy="true">
      <div className="h-8 w-48 rounded-lg bg-surface-alt" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-20 rounded-2xl border border-border bg-surface shadow-card" />
        ))}
      </div>
      <div className="space-y-3 rounded-2xl border border-border bg-surface p-5 shadow-card">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-5 rounded bg-surface-alt" />
        ))}
      </div>
    </div>
  );
}
