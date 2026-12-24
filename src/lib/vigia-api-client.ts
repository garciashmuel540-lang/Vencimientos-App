export type VigiaTokenStorageMode = "memory" | "localStorage";

export interface VigiaApiClientOptions {
  baseUrl: string;
  storageMode?: VigiaTokenStorageMode;
  tokenStorageKey?: string;
  timeoutMs?: number;
}

export interface VigiaLoginRequest {
  username: string;
  password: string;
}

export interface VigiaLoginResponse {
  token: string;
  tokenType?: string;
  expiresAt?: string;
  user?: string;
}

export interface VigiaStoreInfo {
  id: string;
  name: string;
  code?: string;
  [key: string]: unknown;
}

export interface VigiaItemSummary {
  id: string;
  itemLookupCode: string;
  description: string;
  price?: number;
  quantity?: number;
  [key: string]: unknown;
}

export interface VigiaItemDetail extends VigiaItemSummary {
  aliases?: string[];
  [key: string]: unknown;
}

export interface VigiaHoldSummary {
  id: string;
  reference?: string;
  status?: string;
  createdAt?: string;
  total?: number;
  [key: string]: unknown;
}

export interface VigiaHoldEntry {
  id: string;
  itemLookupCode: string;
  description: string;
  quantity: number;
  price?: number;
  [key: string]: unknown;
}

export interface VigiaHoldDetail extends VigiaHoldSummary {
  entries: VigiaHoldEntry[];
}

export class VigiaApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "VigiaApiError";
    this.status = status;
    this.body = body;
  }
}

function normalizeHttpsBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed.toLowerCase().startsWith("https://")) {
    throw new Error("Solo se permiten conexiones HTTPS (https://) hacia la API de Vigía.");
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:") {
    throw new Error(`URL base HTTPS inválida: ${rawBaseUrl}`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

function isLocalStorageAvailable(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
  } catch {
    return false;
  }
}

export class VigiaApiClient {
  private readonly baseUrl: string;
  private readonly storageMode: VigiaTokenStorageMode;
  private readonly tokenStorageKey: string;
  private readonly timeoutMs: number;
  private memoryToken: string | null = null;

  constructor(options: VigiaApiClientOptions) {
    this.baseUrl = normalizeHttpsBaseUrl(options.baseUrl);
    this.storageMode = options.storageMode ?? "memory";
    this.tokenStorageKey = options.tokenStorageKey ?? "vigia_api_jwt_token";
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  getToken(): string | null {
    if (this.storageMode === "localStorage" && isLocalStorageAvailable()) {
      const stored = window.localStorage.getItem(this.tokenStorageKey);
      if (stored) {
        this.memoryToken = stored;
        return stored;
      }
    }
    return this.memoryToken;
  }

  setToken(token: string | null): void {
    this.memoryToken = token && token.trim() ? token.trim() : null;
    if (this.storageMode === "localStorage" && isLocalStorageAvailable()) {
      if (this.memoryToken) {
        window.localStorage.setItem(this.tokenStorageKey, this.memoryToken);
      } else {
        window.localStorage.removeItem(this.tokenStorageKey);
      }
    }
  }

  clearToken(): void {
    this.setToken(null);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");

    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const token = this.getToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;

    try {
      const response = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
      });

      const contentType = response.headers.get("content-type") ?? "";
      const isJson = contentType.includes("application/json");
      const payload = isJson ? await response.json() : await response.text();

      if (!response.ok) {
        throw new VigiaApiError(
          `Error ${response.status} al consultar ${path}`,
          response.status,
          payload
        );
      }

      return payload as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async login(credentials: VigiaLoginRequest): Promise<VigiaLoginResponse> {
    const result = await this.request<VigiaLoginResponse>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify(credentials),
    });
    if (result?.token) {
      this.setToken(result.token);
    }
    return result;
  }

  getStore(): Promise<VigiaStoreInfo> {
    return this.request<VigiaStoreInfo>("/api/v1/store", { method: "GET" });
  }

  searchItems(query: string, limit?: number): Promise<VigiaItemSummary[]> {
    const params = new URLSearchParams({ q: query });
    if (typeof limit === "number" && Number.isFinite(limit)) {
      params.set("limit", String(limit));
    }
    return this.request<VigiaItemSummary[]>(`/api/v1/items/search?${params.toString()}`, {
      method: "GET",
    });
  }

  getItemByCode(code: string): Promise<VigiaItemDetail> {
    return this.request<VigiaItemDetail>(`/api/v1/items/${encodeURIComponent(code)}`, {
      method: "GET",
    });
  }

  getHolds(params?: { status?: string; limit?: number }): Promise<VigiaHoldSummary[]> {
    const search = new URLSearchParams();
    if (params?.status) {
      search.set("status", params.status);
    }
    if (typeof params?.limit === "number" && Number.isFinite(params.limit)) {
      search.set("limit", String(params.limit));
    }
    const qs = search.toString();
    return this.request<VigiaHoldSummary[]>(`/api/v1/holds${qs ? `?${qs}` : ""}`, {
      method: "GET",
    });
  }

  getHoldDetail(id: string): Promise<VigiaHoldDetail> {
    return this.request<VigiaHoldDetail>(`/api/v1/holds/${encodeURIComponent(id)}`, {
      method: "GET",
    });
  }
}

export function createVigiaApiClient(options: VigiaApiClientOptions): VigiaApiClient {
  return new VigiaApiClient(options);
}
