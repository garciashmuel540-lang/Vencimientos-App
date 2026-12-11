import { TeamShiftPage } from "@/components/pages/team-shift-page";
import { createFileRoute } from "@tanstack/react-router";
import { RitmoSchedulePage } from "@/components/pages/ritmo-schedule-page";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";

export const Route = createFileRoute("/horarios")({ component: ScheduleRoute });

function ScheduleRoute() {
  const { user } = useSupabaseAuth();
  if (!user) return null;
  return user.isAdmin ? <RitmoSchedulePage key={user.id} owner={user.id} />
    : <TeamShiftPage key={user.id} weekly />;
}
