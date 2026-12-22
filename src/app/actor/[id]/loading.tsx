export default function Loading() {
  return <div role="status" aria-label="Chargement de la distribution" className="mx-auto max-w-[1480px] px-4 pt-24 sm:px-6 lg:px-10 lg:pt-32">
    <div className="flex items-center gap-6 pb-6">
      <div className="aspect-[3/4] w-24 rounded-2xl bg-black sm:w-[185px] lg:w-[224px]" />
      <div className="flex-1 space-y-5"><div className="h-10 w-2/3 rounded-lg bg-black"/><div className="h-24 rounded-lg bg-black"/></div>
    </div>
    <div className="mt-12 grid grid-cols-2 gap-5 sm:grid-cols-4 lg:grid-cols-6">{Array.from({length:6},(_,i)=><div key={i} className="aspect-[2/3] rounded-2xl bg-black"/>)}</div>
  </div>;
}
