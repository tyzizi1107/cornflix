"use client";

import { CalendarLoading } from "../page-placeholders";
import { CalendarView, type CalendarData } from "./calendar-view";
import { peekClientCache } from "@/lib/client-cache";

export function CalendarPreview() {
  const snapshot = peekClientCache<CalendarData>("home-calendar");
  if (!snapshot || snapshot.week[snapshot.todayIndex]?.date !== Number(
    new Intl.DateTimeFormat("fr-FR", { day: "numeric", timeZone: "Europe/Paris" }).format(new Date())
  )) return <CalendarLoading />;
  return (
    <div className="relative isolate mx-auto min-h-screen max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <CalendarView {...snapshot} preview />
    </div>
  );
}
