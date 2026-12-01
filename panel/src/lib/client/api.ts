// Cliente HTTP mínimo para componentes de navegador. Normaliza el formato de error del API.

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: { fields?: Record<string, string>; currentVersion?: number; [key: string]: unknown };
}

export type ApiResult<T> = { ok: true; data: T; status: number } | { ok: false; error: ApiErrorBody; status: number };

export async function apiFetch<T>(url: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok) return { ok: true, data: payload as T, status: response.status };
    const error = (payload as { error?: ApiErrorBody }).error ?? {
      code: "HTTP_ERROR",
      message: response.status === 401 ? "Tu sesión venció. Volvé a iniciar sesión." : "No se pudo completar la acción.",
    };
    return { ok: false, error, status: response.status };
  } catch {
    return { ok: false, error: { code: "NETWORK", message: "Sin conexión con el servidor. Reintentá." }, status: 0 };
  }
}
