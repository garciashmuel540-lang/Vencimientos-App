// Read-only interpretation of Workspace → Plan Hot Dog. This is a production
// forecast from RMH history, not a configured sales target or inventory count.
const DAY = 86_400_000;
const BLOCKS = 8;
const THRESHOLD = 0.15; // Workspace Plan Hot Dog default; local overrides are not shared.
const dayNames = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"] as const;

type HotDogStore = { c?: unknown; h?: unknown };
type HotDogSnapshot = { dias?: unknown; desde?: unknown; generado?: unknown; tiendas?: unknown };
type Row = { day: number; blocks: number[][]; total: number };

export function hotDogStoreCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(?:AMPM|A|PM)[\s-]*([0-9]{1,4})$/i.exec(value.trim());
  return match ? "AMPM" + match[1] : null;
}

function dateMs(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}
function weekday(time: number) { return (new Date(time).getUTCDay() + 6) % 7; }
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const rounding = (x: number) => Math.max(0, Math.ceil(x - 0.5));

function parseStore(encoded: string, days: number): number[][] | null {
  if (encoded.length > days * 240) return null;
  const list = encoded.split(";");
  if (list.length === days + 1 && list.at(-1) === "") list.pop();
  if (list.length > days) return null;
  const result: number[][] = [];
  for (let i = 0; i < days; i++) {
    const values = list[i]?.split(",") ?? [];
    if (values.length === 25 && values.at(-1) === "") values.pop();
    const totals = Array<number>(BLOCKS).fill(0);
    if (values.length > 24) return null;
    for (const [hour, raw] of values.entries()) {
      if (!raw) continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || Math.abs(value) > 1e6) return null;
      totals[Math.floor(hour / 3)] += value;
    }
    result.push(totals);
  }
  return result;
}

function weeks(series: number[][], origin: number, lastDay: number): Row[] {
  const all: Row[] = [];
  for (let day = (7 - weekday(origin)) % 7; day + 6 <= lastDay; day += 7) {
    const blocks = series.slice(day, day + 7);
    all.push({ day, blocks, total: blocks.flat().reduce((sum, n) => sum + n, 0) });
  }
  return all;
}

function payWeek(origin: number, monday: number) {
  for (let i = 0; i < 7; i++) {
    const d = new Date(origin + (monday + i) * DAY);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    if (d.getUTCDate() === 15 || d.getUTCDate() === last) return true;
  }
  return false;
}

function typical(rows: Row[], requireTrend: boolean) {
  const totals = rows.map((row) => row.total).sort((a, b) => a - b);
  const half = Math.floor(totals.length / 2);
  const m = totals.length ? (totals[half] + totals[Math.floor((totals.length - 1) / 2)]) / 2 : 0;
  if (m <= 0) return requireTrend ? [] : rows;
  return rows.filter((row) => Math.abs((row.total - m) / m) <= THRESHOLD);
}

export interface HotDogReading {
  cutoff: string;
  cutoffDay: string;
  weekMode: "normal" | "pago";
  samples: number;
  expected: number;
  weeklyExpected: number;
  blockExpected: number;
  actual: number | null;
  weeklyActual: number | null;
  targetDay: string;
}

export function workspaceHotDogReading(
  payload: unknown,
  store: string,
  requestedDay: string,
  managuaHour: number,
): HotDogReading | null {
  if (!payload || typeof payload !== "object") return null;
  const d = payload as HotDogSnapshot;
  if (typeof d.dias !== "number" || !Number.isInteger(d.dias) || d.dias < 7 || d.dias > 550 ||
      !Array.isArray(d.tiendas) || d.tiendas.length > 500 ||
      typeof d.generado !== "string" || !/^\d{4}-\d{2}-\d{2}[ T](?:[01]\d|2[0-3]):[0-5]\d/.test(d.generado)) return null;
  const origin = dateMs(d.desde);
  const generated = dateMs(d.generado.slice(0, 10));
  const target = dateMs(requestedDay);
  if (![origin, generated, target, managuaHour].every(Number.isFinite) ||
      managuaHour < 0 || managuaHour >= 24) return null;
  const genDay = (generated - origin) / DAY;
  const complete = genDay - (Number(d.generado.slice(11, 13)) >= 23 ? 0 : 1);
  if (genDay < 0 || genDay > d.dias || complete < 6 || complete >= d.dias) return null;
  const index = (target - origin) / DAY;
  const day = weekday(target);
  const monday = index - day;
  const isPay = payWeek(origin, monday);
  const stores = (d.tiendas as HotDogStore[]).filter((t) =>
    t && typeof t === "object" && hotDogStoreCode(t.c) === store,
  );
  if (stores.length !== 1 || typeof stores[0].h !== "string") return null;
  const own = parseStore(stores[0].h, d.dias);
  if (!own) return null;
  const ownWeeks = weeks(own, origin, complete);
  if (!ownWeeks.length) return null;
  const baseline = typical(ownWeeks.filter((w) => !payWeek(origin, w.day)), true);
  const used = (baseline.length ? baseline : typical(ownWeeks, false)).slice(-8);
  if (!used.length) used.push(ownWeeks.at(-1)!);

  let regular: Row[] = [];
  let pay: Row[] = [];
  if (isPay) {
    // The original dashboard uses the chain only to calculate the pay-week
    // multiplier; no other store's figures are returned or sent to a model.
    const chain = Array.from({ length: d.dias }, () => Array<number>(BLOCKS).fill(0));
    for (const item of d.tiendas as HotDogStore[]) {
      if (!item || typeof item.h !== "string") return null;
      const series = parseStore(item.h, d.dias);
      if (!series) return null;
      for (let i = 0; i < series.length; i++) {
        for (let b = 0; b < BLOCKS; b++) chain[i][b] += series[i][b];
      }
    }
    const all = weeks(chain, origin, complete);
    regular = typical(all.filter((w) => !payWeek(origin, w.day)), true);
    pay = typical(all.filter((w) => payWeek(origin, w.day)), true);
  }

  const forecasts = used[0].blocks.map((blocks, k) => blocks.map((_, b) => {
    const normal = mean(used.map((w) => w.blocks[k][b]));
    const normalChain = mean(regular.map((w) => w.blocks[k][b]));
    const factor = normalChain > 0 && pay.length
      ? mean(pay.map((w) => w.blocks[k][b])) / normalChain : 1;
    return normal * factor;
  }));
  const daily = forecasts.map((blocks) => blocks.reduce((x, y) => x + y, 0));

  return {
    cutoff: d.generado.slice(0, 16).replace(/[T ]/, " · "),
    cutoffDay: d.generado.slice(0, 10),
    weekMode: isPay ? "pago" : "normal",
    samples: used.length,
    expected: rounding(daily[day]),
    weeklyExpected: rounding(daily.reduce((x, y) => x + y, 0)),
    blockExpected: rounding(forecasts[day][Math.floor(managuaHour / 3)]),
    actual: index >= 0 && index <= complete ? own[index].reduce((x, y) => x + y, 0) : null,
    weeklyActual: monday >= 0 && monday + 6 <= complete
      ? own.slice(monday, monday + 7).flat().reduce((x, y) => x + y, 0) : null,
    targetDay: requestedDay,
  };
}

const unit = (n: number) => `${n.toLocaleString("es-NI")} ${n === 1 ? "hot dog" : "hot dogs"}`;

export function answerWorkspaceHotDog(reading: HotDogReading, text: string, store: string, hour: number, today: string) {
  const weekly = /\b(semana|semanal)\b/.test(text);
  const official = /\b(oficial|asignad[ao]|cuota|mensual|trimestral)\b/.test(text);
  const actual = /\b(vendi(?:dos?|mos|o|eron)?|ventas reales|ventas? registrad[ao]s?|cuantos (?:se )?vend[eon]|cuanto (?:se )?vendio)\b/.test(text);
  const block = /\b(ahora|bloque|grill|poner|preparar)\b/.test(text) && reading.targetDay === today;
  const dateLabel = `${dayNames[weekday(dateMs(reading.targetDay))]} ${reading.targetDay}`;
  const source = `Fuente: **Workspace → Plan Hot Dog**, corte RMH **${reading.cutoff}** (Nicaragua).`;
  if (actual && /\b(mensual|trimestral|anual|mes)\b/.test(text)) return `Esta consulta verifica ventas reales por día o semana cerrada. No confirmé el total para ese período.\n\n${source}`;
  if (official) return `El Plan Hot Dog no muestra una cuota oficial para **${store}**; muestra un pronóstico basado en RMH.\n\n${source}`;
  if (actual) {
    const n = weekly ? reading.weeklyActual : reading.actual;
    return (n === null
      ? `El corte no tiene ventas cerradas para **${store}** ${weekly ? "en esa semana" : `el ${dateLabel}`}. No voy a reportar la proyección como venta real.`
      : `RMH registró **${unit(n)}** en **${store}** ${weekly ? "en esa semana completa" : `el ${dateLabel}`}.`) + `\n\n${source}`;
  }
  if (/\b(pan|bolsas|pedido|salchichas?)\b/.test(text)) {
    return `El pronóstico de **${store}** para el ${dateLabel} es **${unit(reading.expected)}**. Esa cifra no es un pedido de pan ni un conteo de insumos; para eso revisá **Pedido de pan** en el tablero.\n\n${source}`;
  }
  const stale = (dateMs(today) - dateMs(reading.cutoffDay)) / DAY >= 2;
  const number = weekly ? reading.weeklyExpected : block ? reading.blockExpected : reading.expected;
  const period = weekly ? "la semana de esa fecha" : block
    ? `el bloque de ${Math.floor(hour / 3) * 3}:00 a ${Math.floor(hour / 3) * 3 + 3}:00 de hoy` : `el ${dateLabel}`;
  return `El plan de **${store}** estima **${unit(number)}** para ${period}. Es una proyección de ${reading.weekMode === "pago" ? "semana de pago" : "semana normal"}, no una cuota oficial.\n\n${source}${stale ? " El corte tiene dos días o más; revisá si hay un plan más reciente en el portal." : ""}`;
}

export function workspaceHotDogDay(text: string, today: string): string | null {
  const start = dateMs(today);
  if (!Number.isFinite(start)) return null;
  const explicit = text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (explicit) return Number.isFinite(dateMs(explicit)) ? explicit : null;
  const offsets: [RegExp, number][] = [
    [/\banteayer\b/, -2], [/\bayer\b/, -1], [/\bmanana\b/, 1],
    [/\bsemana pasada\b/, -7], [/\b(?:proxima|siguiente) semana\b|\bsemana (?:proxima|siguiente)\b/, 7],
  ];
  const matched = offsets.find(([re]) => re.test(text));
  if (matched) return new Date(start + matched[1] * DAY).toISOString().slice(0, 10);
  const days = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"];
  const named = days.findIndex((d) => new RegExp(`\\b${d}\\b`).test(text));
  return named < 0 ? today : new Date(start + ((named - weekday(start) + 7) % 7) * DAY).toISOString().slice(0, 10);
}
