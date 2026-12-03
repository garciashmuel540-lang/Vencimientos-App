import { createFileRoute } from "@tanstack/react-router";
import { RitmoSchedulePage } from "@/components/pages/ritmo-schedule-page";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";

export const Route = createFileRoute("/horarios")({ component: ScheduleRoute });

function ScheduleRoute() {
  const { user } = useSupabaseAuth();
  return user ? <RitmoSchedulePage key={user.id} owner={user.id} /> : null;
}
