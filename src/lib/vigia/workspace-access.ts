export type WorkspaceAccess = "administrator" | "employee";

const management = new Set(["gerente_tienda","gerente_zona","gerente_distrito","admin"]);

export function workspaceAccessFor(
  administrator: boolean, upstreamRole: string, username: string,
): WorkspaceAccess | null {
  const role = upstreamRole.trim().toLowerCase();
  if (administrator) return management.has(role) ? "administrator" : null;
  return role === "turno_pm" && /^PM[0-9]{1,4}$/i.test(username.trim()) ? "employee" : null;
}

const employeeFields = new Set(["fecha", "cod", "precio_antes", "precio_despues", "descripcion", "proveedor"]);
export function workspaceReadAllowed(
  access: WorkspaceAccess, table: string, select: string | null, writes = false,
) {
  if (access === "administrator") return true;
  return !writes && table === "precio_cambios" && Boolean(select &&
    select.split(",").every((field) => employeeFields.has(field.trim())));
}

export function isRestrictedWorkspaceQuestion(question: string) {
  const text = question.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  return /\b(?:planillas?|nominas?|salarios?|sueldos?|horas?\s+extras?|horas?\s+extraordinarias?|datos\s+(?:privados|personales)|comprobantes?|pagos?\s+del\s+personal)\b/.test(text);
}
