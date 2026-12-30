export function AdminPageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="relative mb-6 overflow-hidden rounded-[28px] border border-line bg-gradient-to-br from-panel-2/85 via-panel/80 to-bg p-5 shadow-[0_30px_80px_-60px_rgba(0,0,0,0.95)] sm:p-7">
      <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full border border-white/[0.05]" />
      <div className="pointer-events-none absolute -right-4 -top-14 h-44 w-44 rounded-full border border-brand/20" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow text-brand-2">{eyebrow}</p>
          <h1 className="page-title mt-2 text-2xl text-white sm:text-3xl">{title}</h1>
          {description ? (
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
