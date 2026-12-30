import { calendrierDepuisApi } from "./api-localization";
import { getClientCached } from "./client-cache";

export function loadCalendar() {
  return getClientCached("home-calendar", 120_000, async () => {
    const response = await fetch("/api/calendrier");
    if (!response.ok) throw new Error("Calendrier indisponible");
    return calendrierDepuisApi(await response.json());
  });
}
