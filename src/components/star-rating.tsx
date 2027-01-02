import { cn } from "@/lib/utils";

function StarGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("h-[1em] w-[1em] shrink-0", className)} fill="currentColor" aria-hidden="true">
      <path
        d="M12 2.4l2.95 5.98 6.6.96-4.78 4.66 1.13 6.57L12 17.57 6.1 20.67l1.13-6.57L2.45 9.34l6.6-.96L12 2.4Z"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Note sur 10 convertie en étoiles sur 5 (5/10 = 2,5 étoiles).
 * Étoiles pleines rouges, étoiles vides sombres ; les demi-étoiles sont gérées.
 */
export function StarRating({
  score,
  size = "text-sm",
  className,
  emptyClassName = "text-white",
}: {
  score: number;
  size?: string;
  className?: string;
  emptyClassName?: string;
}) {
  if (!Number.isFinite(score) || score <= 0) return null;
  const stars = Math.min(5, Math.max(0, Math.round((score / 2) * 2) / 2));
  const label = `Note : ${score.toFixed(1)} sur 10`;
  return (
    <span className={cn("inline-flex items-center gap-1 leading-none", className)} title={label} aria-label={label} role="img">
      {Array.from({ length: 5 }, (_, index) => {
        const fill = Math.max(0, Math.min(1, stars - index));
        return (
          <span key={index} className={cn("relative inline-block leading-none", size)} aria-hidden="true">
            <StarGlyph className={cn("cf-star-empty", emptyClassName)} />
            {fill > 0 && (
              <span
                className="absolute inset-y-0 left-0 overflow-hidden"
                style={{ width: `${fill * 100}%` }}
              >
                <StarGlyph className="cf-star-full text-[#e11d2e]" />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}
