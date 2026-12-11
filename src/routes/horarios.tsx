import { createFileRoute, Link } from "@tanstack/react-router";
import { RitmoSchedulePage } from "@/components/pages/ritmo-schedule-page";
import { useSupabaseAuth } from "@/lib/auth/supabase-auth";

export const Route = createFileRoute("/horarios")({ component: ScheduleRoute });

function ScheduleRoute() {
  const { user } = useSupabaseAuth();
  if (!user) return null;
  return user.isAdmin ? <RitmoSchedulePage key={user.id} owner={user.id} />
    : <div className="p-4"><Link to="/mi-turno" className="text-primary underline">Ver mi turno</Link></div>;
}
