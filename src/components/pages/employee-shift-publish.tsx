import { publishTeamSchedule } from "@/lib/vigia/team-shifts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { listAdminUsers, type AdminUser } from "@/lib/data/admin-users-supabase";
import { publishPersonalShifts, refreshPersonalShifts } from "@/lib/vigia/employee-shifts";
import type { RitmoSchedule } from "@/lib/vigia/ritmo";

export function EmployeeShiftPublish({ schedule, owner }: { schedule: RitmoSchedule; owner: string }) {
  const [people, setPeople] = useState<AdminUser[]>();
  const [person, setPerson] = useState("");
  const [employee, setEmployee] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (schedule.weeks.length)
      void Promise.all([refreshPersonalShifts(schedule,owner),publishTeamSchedule(schedule)]).catch(() => { if (active) setStatus("No se pudieron actualizar los turnos compartidos."); });
    return () => { active = false; };
  }, [schedule,owner]);

  const options = schedule.staff.filter((member) =>
    schedule.staff.filter((other) => other.id === member.id).length === 1,
  );
  return <Card className="grid gap-3 p-4">
    <h2 className="font-semibold">Compartir turnos con colaboradores</h2>
    <p className="text-xs text-muted-foreground">Vinculá la persona de RITMO con su cuenta de Vigía. Se publica el horario de la tienda: nombres y turnos programados, sin planilla, horas extra ni marcajes.</p>
    {!people ? <Button type="button" variant="outline" disabled={busy || !schedule.weeks.length} onClick={async () => {
      setBusy(true); setStatus("");
      try { setPeople((await listAdminUsers()).filter((user) => user.role === "employee" && user.email)); }
      catch { setStatus("No se pudieron cargar las cuentas de Vigía."); }
      finally { setBusy(false); }
    }}>Vincular colaborador</Button> :
      <div className="grid gap-2">
        <label className="grid gap-1 text-sm">Persona en RITMO
          <select className="min-h-11 rounded-lg border bg-card px-2" value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Elegí una persona</option>
            {options.map((member) => <option key={member.id} value={member.id}>{member.name} ({member.id})</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Cuenta en Vigía
          <select className="min-h-11 rounded-lg border bg-card px-2" value={employee} onChange={(e) => setEmployee(e.target.value)}>
            <option value="">Elegí una cuenta</option>
            {people.map((user) => <option key={user.id} value={user.id}>{user.email}</option>)}
          </select>
        </label>
        <Button type="button" disabled={busy || !employee || !person} onClick={async () => {
          setBusy(true); setStatus("");
          try {
            await publishPersonalShifts(schedule,person,employee,true);
            await publishTeamSchedule(schedule);
            setStatus("Turnos publicados. Se actualizan cuando volvés a consultar este horario.");
            setPerson(""); setEmployee("");
          } catch { setStatus("No se pudieron publicar los turnos."); }
          finally { setBusy(false); }
        }}>Vincular y publicar solo turnos</Button>
      </div>}
    {status && <p role="status" className="text-sm">{status}</p>}
  </Card>;
}
