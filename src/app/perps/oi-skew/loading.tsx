const BLOCK = "rounded-lg bg-ink/8 motion-safe:animate-pulse";
const KPI_CARDS = 4;
const TABLE_ROWS = 6;

export default function Loading() {
  return (
    <article
      aria-busy="true"
      className="mx-auto max-w-[1400px] px-4 sm:px-6 py-10 sm:py-14"
    >
      <p className="sr-only" role="status">
        Loading open interest skew
      </p>
      <div className={`${BLOCK} h-3 w-40 mb-4`} />
      <div className={`${BLOCK} h-12 w-full max-w-xl mb-4`} />
      <div className={`${BLOCK} h-16 w-full max-w-2xl mb-8`} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {Array.from({ length: KPI_CARDS }, (_, i) => (
          <div key={i} className={`${BLOCK} h-20`} />
        ))}
      </div>
      <div className="space-y-2">
        {Array.from({ length: TABLE_ROWS }, (_, i) => (
          <div key={i} className={`${BLOCK} h-14`} />
        ))}
      </div>
    </article>
  );
}
