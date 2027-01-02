import { FigPlayIcon } from "./figma-icons";

/** Effet commun aux visuels cliquables. Le lien ou bouton parent reste seul interactif. */
export function PosterHover({ play = false }: { play?: boolean }) {
  return (
    <span aria-hidden="true" className="cf-poster-hover">
      {play && <span className="cf-poster-hover-icon"><FigPlayIcon className="size-6" /></span>}
    </span>
  );
}
