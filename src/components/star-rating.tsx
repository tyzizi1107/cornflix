import { cn } from "@/lib/utils";

/**
 * Note sur 10 convertie en étoiles sur 5 (5/10 = 2,5 étoiles).
 * Les demi-étoiles sont affichées.
 */
export function StarRating({
  score,
  size = "text-sm",
  className,
}: {
  score: number;
  size?: string;
  className?: string;
}) {
  if (!Number.isFinite(score) || score <= 0) return null;
  const stars = Math.min(5, Math.max(0, Math.round((score / 2) * 2) / 2));
  const label = `Note : ${score.toFixed(1)} sur 10`;
  return (
    <span className={cn("inline-flex items-center gap-0.5 leading-none", className)} title={label} aria-label={label} role="img">
      {Array.from({ length: 5 }, (_, index) => {
        const fill = Math.max(0, Math.min(1, stars - index));
        return (
          <span key={index} className={cn("relative inline-block leading-none", size)} aria-hidden="true">
            <span className="opacity-30">★</span>
            <span
              className="absolute inset-y-0 left-0 overflow-hidden whitespace-nowrap text-amber-400"
              style={{ width: `${fill * 100}%` }}
            >
              ★
            </span>
          </span>
        );
      })}
    </span>
  );
}
