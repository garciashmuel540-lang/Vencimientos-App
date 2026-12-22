import { postTwaMessage, subscribeTwaMessage } from "./workspace-crop";
import type { RmhHoldPayload, RmhHoldResult, RmhStoreInfo, VigiaRmhBridge } from "./rmh-holds";

export interface RmhBridgeState { available: boolean; configured: boolean; store: RmhStoreInfo | null; error: string | null; }

type Pending = { resolve: (msg: Record<string, unknown>) => void; reject: (err: Error) => void; timer: number; };

let state: RmhBridgeState = { available: false, configured: false, store: null, error: null };

const pending = new Map<string, Pending>();
const stateListeners = new Set<() => void>();

function emit() { for (const listener of stateListeners) listener(); }

function sendRequest(type: string, extra?: Record<string, unknown>, timeoutMs = 20_000): Promise<Record<string, unknown>> { const id = crypto.randomUUID(); return new Promise((resolve, reject) => { const timer = window.setTimeout(() => { pending.delete(id); reject(new Error("Tiempo de espera agotado al conectar con RMH por Wi-Fi.")); }, timeoutMs); pending.set(id, { resolve, reject, timer }); if (!postTwaMessage({ type, id, ...(extra ?? {}) })) { window.clearTimeout(timer); pending.delete(id); reject(new Error("El canal nativo de Vigía Android no está disponible.")); } }); }

const nativeBridge: VigiaRmhBridge = { async detectStore(): Promise<RmhStoreInfo | null> { const msg = await sendRequest("vigia-rmh-detect-store-request", undefined, 15_000); if (typeof msg.error === "string" && msg.error.trim()) { state = { ...state, store: null, error: msg.error }; emit(); throw new Error(msg.error); } const store = (msg.store && typeof msg.store === "object") ? (msg.store as RmhStoreInfo) : null; state = { ...state, store, error: null }; emit(); return store; }, async createTransactionHold(payload: RmhHoldPayload): Promise<RmhHoldResult> { const msg = await sendRequest("vigia-rmh-hold-request", { payload }, 30_000); if (typeof msg.error === "string" && msg.error.trim()) { throw new Error(msg.error); } const holdId = msg.holdId; if (holdId === undefined || holdId === null || String(holdId).trim() === "") { throw new Error("RMH no devolvió el ID de la venta en espera (holdId)."); } return { holdId: String(holdId), ...(typeof msg.storeCode === "string" && msg.storeCode.trim() ? { storeCode: msg.storeCode.trim() } : {}) }; } };

if (typeof window !== "undefined") { subscribeTwaMessage((msg) => { const type = typeof msg.type === "string" ? msg.type : ""; if (type === "vigia-rmh-ready") { state = { ...state, available: true, configured: Boolean(msg.configured), error: null }; window.VigiaRmhBridge = nativeBridge; emit(); return; } const id = typeof msg.id === "string" ? msg.id : ""; if (!id) return; const req = pending.get(id); if (!req) return; window.clearTimeout(req.timer); pending.delete(id); req.resolve(msg); }); }

export function getRmhBridgeState(): RmhBridgeState { return state; }

export function subscribeRmhBridge(listener: () => void) { stateListeners.add(listener); return () => { stateListeners.delete(listener); }; }

export async function openRmhConfig(): Promise<boolean> { const msg = await sendRequest("vigia-rmh-config-request", undefined, 180_000); const configured = Boolean(msg.configured); state = { ...state, configured, ...(configured ? {} : { store: null, error: null }) }; emit(); return configured; }
