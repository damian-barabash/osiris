// Отчёт об ошибке в журнал админки (Edge Function `site`, action error). Без личных данных: текст, стек, адрес страницы.
import { FN, SUPABASE_KEY, WEB_VERSION } from "@/config";

let sent = 0;
const seen = new Set<string>();

export function reportError(e: unknown, where = "") {
  try {
    const err = e as { message?: string; stack?: string };
    const message = String(err?.message ?? e).slice(0, 500);
    const key = where + message;
    if (seen.has(key) || sent >= 8 || /ResizeObserver loop|Script error\.?$/.test(message)) return; // не шумим
    seen.add(key);
    sent++;
    const body = JSON.stringify({ action: "error", source: "web", where, message, stack: String(err?.stack ?? "").slice(0, 3000), url: location.pathname + location.hash.split("?")[0], version: WEB_VERSION });
    void fetch(`${FN}/site`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY }, body, keepalive: true }).catch(() => {});
  } catch { /* отчёт об ошибке не должен ронять страницу */ }
}

export function installErrorReporting() {
  // После выкладки старые файлы (chunk/css с прежним хэшем) пропадают: у человека, открывшего страницу до выкладки,
  // ленивая загрузка падает «Unable to preload CSS / Failed to fetch dynamically imported module».
  // Тогда один раз перезагружаем страницу (новый index.html знает новые имена); повтор в течение минуты — уже ошибка.
  window.addEventListener("vite:preloadError", (ev) => {
    const KEY = "osiris_preload_reload";
    let last = 0;
    try { last = Number(sessionStorage.getItem(KEY) ?? 0); } catch { /* приватный режим */ }
    if (Date.now() - last < 60_000) return; // уже перезагружали — пусть ошибка дойдёт до админки
    ev.preventDefault();
    try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* */ }
    location.reload();
  });
  window.addEventListener("error", (ev) => reportError(ev.error ?? ev.message, "window"));
  window.addEventListener("unhandledrejection", (ev) => reportError(ev.reason, "promise"));
}
