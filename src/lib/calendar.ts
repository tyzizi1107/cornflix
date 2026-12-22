import { after } from "next/server";
import { scrapeAnimeCalendar } from "./calendar-scraper";

export const CALENDAR_DAYS = [
  "Lundi",
  "Mardi",
  "Mercredi",
  "Jeudi",
  "Vendredi",
  "Samedi",
  "Dimanche",
] as const;

export type CalendarEntry = {
  id: string;
  /** Identifiant TMDB de la fiche, quand il est connu (pour le lien vers la fiche). */
  tmdbId?: string | null;
  titre: string;
  affiche: string | null;
  /** Type de contenu (animé, film, série) — optionnel, pour le rendu. */
  mediaType?: "anime" | "film" | "serie";
  /** Événement représenté : sortie, nouvel épisode ou ajout au catalogue. */
  eventType?: "release" | "episode" | "added";
  genres: string[];
  synopsis: string;
  season: string | null;
  episode: string | null;
  episodeTitle: string | null;
  episodeStill: string | null;
  time: string | null;
  startMinutes: number;
  /** Disponible sur Lumixx/Lumioo (flux vidéo). */
  disponible?: boolean;
};

export type CalendarDay = {
  day: string;
  vo: CalendarEntry[];
  vf: CalendarEntry[];
};

export type WeekDay = {
  index: number;
  day: string;
  short: string;
  date: number;
  month: string;
  isToday: boolean;
};

const MONTH_NAMES = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];

const DAY_SHORTS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

/**
 * Informations de la semaine courante (du lundi au dimanche).
 */
export function getWeekInfo(): { todayIndex: number; week: WeekDay[] } {
  const now = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }) + "T12:00:00");
  // En JavaScript, Dimanche = 0. Nous voulons Lundi = 0, Dimanche = 6.
  const jsDay = now.getDay();
  const todayIndex = jsDay === 0 ? 6 : jsDay - 1;

  // Calcul du lundi de la semaine courante
  const monday = new Date(now);
  monday.setDate(now.getDate() - todayIndex);
  monday.setHours(0, 0, 0, 0);

  const week: WeekDay[] = CALENDAR_DAYS.map((day, index) => {
    const current = new Date(monday);
    current.setDate(monday.getDate() + index);

    return {
      index,
      day,
      short: DAY_SHORTS[index],
      date: current.getDate(),
      month: MONTH_NAMES[current.getMonth()],
      isToday: index === todayIndex,
    };
  });

  return { todayIndex, week };
}

/**
 * Récupère le planning consolidé de la semaine.
 */
export async function getCalendar(): Promise<CalendarDay[]> {
  return scrapeAnimeCalendar(after);
}
