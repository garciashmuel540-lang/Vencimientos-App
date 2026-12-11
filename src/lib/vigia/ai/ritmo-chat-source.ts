import { supabase } from "@/lib/supabase";
import { loadRitmoSchedule, renewRitmo, RitmoAccessError } from "../ritmo";
import { disconnectRitmoSession, readRitmoSession, replaceRitmoSession } from "../ritmo-session";
import { readRitmoChat, type RitmoChatContext } from "./ritmo-chat";

export async function queryRitmoChat(owner: string, signal: AbortSignal): Promise<RitmoChatContext> {
  signal.throwIfAborted();
  const verified = (await supabase?.auth.getUser().catch(() => null))?.data.user;
  if (verified?.id !== owner || verified.app_metadata?.vigia_role !== "admin")
    return { status: "connect", schedule: null };
  // Reuse the schedule if the authenticated screen just loaded it.
  const onScreen = readRitmoChat(owner);
  if (onScreen?.status === "loading") return onScreen;
  const saved = readRitmoSession(owner);
  if (!saved) return onScreen ?? { status: "connect", schedule: null };
  if (onScreen?.status === "ready" && onScreen.schedule &&
      Date.now() - Date.parse(onScreen.schedule.checkedAt) < 5 * 60_000) return onScreen;
  let expected = saved;
  try {
    const access = await renewRitmo(saved, signal);
    signal.throwIfAborted();
    const rotated = replaceRitmoSession(saved, access);
    if (!rotated) return { status: "connect", schedule: null };
    expected = rotated;
    const store = access.stores.length === 1 ? access.stores[0] : rotated.store;
    if (!store || !access.stores.includes(store))
      return { status: "choose-store", schedule: null };
    const schedule = await loadRitmoSchedule(access, store, signal);
    signal.throwIfAborted();
    if (readRitmoSession(owner)?.refreshToken !== rotated.refreshToken)
      return { status: "connect", schedule: null };
    return { status: "ready", schedule, account: access.email };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof RitmoAccessError) disconnectRitmoSession(owner, expected.refreshToken);
    throw error;
  }
}
