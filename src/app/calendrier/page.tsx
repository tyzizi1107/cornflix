import type { Metadata } from "next";
import { CalendarView } from "@/components/calendar/calendar-view";
import { AlertTriangleIcon } from "@/components/icons";
import { getCalendar, getWeekInfo, type CalendarDay } from "@/lib/calendar";

export const metadata: Metadata = {
  title: "Calendrier des sorties · CornFlix",
  description:
    "Planning hebdomadaire des sorties de films, séries, animes, scans et webcomics, jour par jour, sur CornFlix.",
};

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const { todayIndex, week } = getWeekInfo();

  let days: CalendarDay[] = [];
  let error: string | null = null;

  try {
    days = await getCalendar();
  } catch (cause) {
    console.error("[calendrier] chargement impossible :", cause);
    error = "Le calendrier est momentanément indisponible. Réessayez dans un instant.";
  }

  return (
    <div className="relative isolate mx-auto min-h-screen max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      {error ? (
        <div className="flex flex-col items-start gap-3 rounded-2xl border border-red-400/25 bg-red-500/[0.06] p-5 sm:flex-row sm:items-center">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-500/10 text-red-300">
            <AlertTriangleIcon className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-black text-white">Planning des sorties indisponible</h1>
            <p className="mt-1 text-xs leading-relaxed text-muted">{error}</p>
          </div>
        </div>
      ) : (
        <CalendarView generatedAt={Date.now()} days={days} todayIndex={todayIndex} week={week} />
      )}
    </div>
  );
}
