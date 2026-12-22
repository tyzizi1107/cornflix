"use server";

import { actorData } from "@/lib/actor-data";

export async function loadActor(id: string) {
  if (!/^[1-9]\d{0,8}$/.test(id)) return null;
  return actorData(id).catch(() => null);
}
