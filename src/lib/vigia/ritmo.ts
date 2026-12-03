import { z } from "zod";
import { readRitmoData, type RitmoStaff, type RitmoWeek } from "./ritmo-schedule";

export const RITMO_PANEL = "https://juliocesargutierrezolivas-cloud.github.io/RITMO/panel.html";

// Public web client identifier from RITMO's published js/firebase-config.js.
const apiKey = "AIzaSyB90skP4IQZ7881nMQsO9xc8GeedxlMjQU";
const signInUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`;
const refreshUrl = `https://securetoken.googleapis.com/v1/token?key=${apiKey}`;
const documents =
  "https://firestore.googleapis.com/v1/projects/ritmo-ampm/databases/(default)/documents";
const passwordLifetime = 60 * 24 * 60 * 60 * 1000;

const timestamp = z.object({ timestampValue: z.string() }).optional();
const profile = z.object({
  activo: z.object({ booleanValue: z.boolean() }).optional(),
  tiendas: z
    .object({
      arrayValue: z.object({ values: z.array(z.object({ stringValue: z.string() })).default([]) }),
    })
    .optional(),
  claveCambiada: timestamp,
  primerLogin: timestamp,
});

const work = z.object({
  contenido: z.object({ stringValue: z.string() }),
  actualizado: timestamp,
});

const authResponse = z.object({
  idToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresIn: z.coerce.number().positive().finite(),
});

const renewalResponse = z.object({
  id_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.coerce.number().positive().finite(),
});

const expiredSessionCodes = new Set([
  "INVALID_REFRESH_TOKEN",
  "TOKEN_EXPIRED",
  "USER_DISABLED",
  "USER_NOT_FOUND",
  "INVALID_GRANT",
]);

export class RitmoAccessError extends Error {}

export class RitmoSessionExpiredError extends RitmoAccessError {}

class RitmoPermissionError extends RitmoAccessError {}

export interface RitmoConnection {
  email: string;
  refreshToken: string;
}

export interface RitmoSession extends RitmoConnection {
  token: string;
  expiresAt: number;
  stores: string[];
}

export interface RitmoSchedule {
  store: string;
  storeName: string;
  updatedAt?: string;
  checkedAt: string;
  weeks: RitmoWeek[];
  staff: RitmoStaff[];
}

async function request(url: string, options: RequestInit, signal: AbortSignal) {
  try {
    return await fetch(url, {
      ...options,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
  } catch {
    throw new Error(
      "No se pudo conectar con el panel de horarios. Revisá tu conexión y volvé a intentar.",
    );
  }
}

async function getDocument(
  collection: "usuarios" | "tiendas" | "trabajo" | "entregas" | "calendario" | "resumen" | "mbk",
  key: string,
  fields: string[],
  token: string,
  signal: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const field of fields) query.append("mask.fieldPaths", field);
  const response = await request(
    `${documents}/${collection}/${encodeURIComponent(key)}?${query}`,
    { headers: { Authorization: `Bearer ${token}` } },
    signal,
  );
  if (response.status === 404) return null;
  if (response.status === 401)
    throw new RitmoSessionExpiredError("La sesión del horario venció. Volvé a conectarte.");
  if (response.status === 403)
    throw new RitmoPermissionError(
      "Esta cuenta no tiene permiso para consultar esa información del horario.",
    );
  if (!response.ok) throw new Error("No se pudo consultar el panel de horarios. Volvé a intentar.");
  const data: { fields?: unknown } = await response.json();
  return data.fields ?? {};
}

export async function connectRitmo(
  email: string,
  password: string,
  signal: AbortSignal,
): Promise<RitmoSession> {
  const account = email.trim().toLowerCase();
  const response = await request(
    signInUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: account, password, returnSecureToken: true }),
    },
    signal,
  );
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    const code = result?.error?.message;
    if (code === "TOO_MANY_ATTEMPTS_TRY_LATER" || response.status === 429) {
      throw new Error("Hubo demasiados intentos. Esperá unos minutos y volvé a intentar.");
    }
    if (response.status === 400) {
      throw new Error(
        "El correo o la contraseña no coinciden. Revisá tus datos e intentá de nuevo.",
      );
    }
    throw new Error("No se pudo iniciar sesión. Intentá de nuevo o abrí el panel de horarios.");
  }

  const auth = authResponse.safeParse(await response.json());
  if (!auth.success) throw new Error("El panel no devolvió una sesión válida.");
  return readSession(account, auth.data, signal);
}

export async function renewRitmo(
  connection: RitmoConnection,
  signal: AbortSignal,
): Promise<RitmoSession> {
  const response = await request(
    refreshUrl,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: connection.refreshToken,
      }),
    },
    signal,
  );
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    if (response.status === 401 || expiredSessionCodes.has(result?.error?.message)) {
      throw new RitmoAccessError("La sesión guardada terminó. Volvé a conectarte.");
    }
    throw new Error("No se pudo renovar la conexión con el horario. Volvé a intentar.");
  }

  const auth = renewalResponse.safeParse(await response.json());
  if (!auth.success) throw new Error("No se pudo renovar la sesión. Volvé a intentar.");
  return readSession(
    connection.email,
    {
      idToken: auth.data.id_token,
      refreshToken: auth.data.refresh_token,
      expiresIn: auth.data.expires_in,
    },
    signal,
  );
}

async function readSession(
  email: string,
  { idToken, refreshToken, expiresIn }: z.infer<typeof authResponse>,
  signal: AbortSignal,
): Promise<RitmoSession> {
  const now = Date.now();
  const assigned = profile.safeParse(
    await getDocument(
      "usuarios",
      email,
      ["activo", "tiendas", "claveCambiada", "primerLogin"],
      idToken,
      signal,
    ),
  );
  if (!assigned.success || !assigned.data.activo?.booleanValue) {
    throw new RitmoAccessError("Esta cuenta todavía no tiene acceso activo al panel de horarios.");
  }

  const user = assigned.data;
  const passwordDate = user.claveCambiada?.timestampValue ?? user.primerLogin?.timestampValue;
  const passwordExpiry = passwordDate ? Date.parse(passwordDate) + passwordLifetime : Infinity;
  if (passwordExpiry <= now) {
    throw new RitmoAccessError(
      "Tu contraseña venció. Cambiala en el panel de horarios y después volvé a conectarte.",
    );
  }
  const stores = [
    ...new Set(
      (user.tiendas?.arrayValue.values ?? [])
        .map((entry) => entry.stringValue)
        .filter((id) => /^[\p{L}\p{N}_-]{1,80}$/u.test(id)),
    ),
  ];
  if (!stores.length)
    throw new RitmoAccessError("Esta cuenta no tiene una tienda asignada en el panel de horarios.");
  return {
    email,
    refreshToken,
    token: idToken,
    expiresAt: Math.min(
      now + expiresIn * 1000,
      Number.isNaN(passwordExpiry) ? Infinity : passwordExpiry,
    ),
    stores,
  };
}

function checkStore(session: RitmoSession, store: string) {
  if (session.expiresAt <= Date.now()) {
    throw new RitmoSessionExpiredError("La sesión del horario venció. Volvé a conectarte.");
  }
  if (!session.stores.includes(store)) {
    throw new RitmoAccessError("La tienda seleccionada no está asignada a esta cuenta.");
  }
}

export async function loadRitmoSchedule(
  session: RitmoSession,
  store: string,
  signal: AbortSignal,
): Promise<RitmoSchedule> {
  checkStore(session, store);
  const [saved, info] = await Promise.all([
    getDocument("trabajo", store, ["contenido", "actualizado"], session.token, signal),
    getDocument("tiendas", store, ["nombre"], session.token, signal),
  ]);
  const name = z.object({ nombre: z.object({ stringValue: z.string() }) }).safeParse(info);
  const schedule = saved === null ? null : work.safeParse(saved);
  if (schedule && !schedule.success)
    throw new Error("El panel devolvió un horario incompleto. Volvé a intentar.");
  return {
    store,
    storeName: name.success ? name.data.nombre.stringValue : store,
    updatedAt: schedule?.data.actualizado?.timestampValue,
    checkedAt: new Date().toISOString(),
    ...(schedule ? readRitmoData(schedule.data.contenido.stringValue) : { weeks: [], staff: [] }),
  };
}

const fieldText = z
  .object({ stringValue: z.string() })
  .transform(({ stringValue }) => stringValue)
  .optional();
const fieldBool = z
  .object({ booleanValue: z.boolean() })
  .transform(({ booleanValue }) => booleanValue)
  .optional();
const fieldNumber = z
  .union([
    z
      .object({ integerValue: z.string().transform(Number).pipe(z.number()) })
      .transform(({ integerValue }) => integerValue),
    z.object({ doubleValue: z.number() }).transform(({ doubleValue }) => doubleValue),
    z.object({ nullValue: z.null() }).transform(() => undefined),
  ])
  .optional();

const delivery = z.object({ estado: fieldText, fecha: timestamp, asistencia: fieldBool });
const calendar = z.object({ limite: timestamp, fechaPlanilla: fieldText, nota: fieldText });
const hours = z.object({ he: fieldNumber, fer: fieldNumber, faltan: fieldNumber });
const allowance = z.object({
  total: fieldNumber,
  presupuesto: fieldNumber,
  diasUsados: fieldNumber,
  montoSol: fieldNumber,
  solicitado: fieldBool,
  aprobado: fieldBool,
});

async function optionalDocument(
  collection: Parameters<typeof getDocument>[0],
  key: string,
  fields: string[],
  token: string,
  signal: AbortSignal,
) {
  try {
    return await getDocument(collection, key, fields, token, signal);
  } catch (cause) {
    if (cause instanceof RitmoPermissionError) return null;
    throw cause;
  }
}

function parseOptional<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
}

export async function loadRitmoPayroll(
  session: RitmoSession,
  store: string,
  date: string,
  signal: AbortSignal,
) {
  checkStore(session, store);
  const period = `${date.slice(0, 7)}-Q${Number(date.slice(-2)) <= 15 ? 1 : 2}`;
  const [submitted, deadline, summary] = await Promise.all([
    optionalDocument(
      "entregas",
      `${store}_${period}`,
      Object.keys(delivery.shape),
      session.token,
      signal,
    ),
    optionalDocument("calendario", period, Object.keys(calendar.shape), session.token, signal),
    optionalDocument("resumen", store, [`heQ.\`${period}\``], session.token, signal),
  ]);
  const aggregate = parseOptional(
    z.object({
      heQ: z.object({
        mapValue: z.object({
          fields: z.record(z.string(), z.object({ mapValue: z.object({ fields: hours }) })),
        }),
      }),
    }),
    summary,
  );
  return {
    delivery: parseOptional(delivery, submitted),
    calendar: parseOptional(calendar, deadline),
    hours: aggregate?.heQ.mapValue.fields[period]?.mapValue.fields ?? null,
  };
}

export async function loadRitmoAllowance(
  session: RitmoSession,
  store: string,
  week: string,
  signal: AbortSignal,
) {
  checkStore(session, store);
  const saved = await optionalDocument(
    "mbk",
    `${store}_${week}`,
    Object.keys(allowance.shape),
    session.token,
    signal,
  );
  return parseOptional(allowance, saved);
}
