export function resumeEpisodeNumber(episodes: Array<{ episode_number: number }>, requested: number, season: number, counts?: Array<{ season_number: number; episode_count: number }>): number | null;
export function resumeCatalogueEpisodeNumber(episodes: Array<{ number: number; absoluteNumber?: number }>, requested: number): number | null;
export function resumeFilmBackdrop(backdrop: string | null | undefined, poster: string | null | undefined): string | null;
export function resumeAbsoluteEpisodeNumber(episodes: Array<{ episode_number: number }>, number: number | null, season: number, counts?: Array<{ season_number: number; episode_count: number }>): number | null;
