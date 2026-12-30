// Hidden pages can be frozen or discarded without pagehide, especially on sleep.
export function onWorkspaceSuspend(flush: () => void) {
  const hidden = () => {
    if (document.hidden) flush();
  };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", hidden);
  document.addEventListener("freeze", flush);
  return () => {
    window.removeEventListener("pagehide", flush);
    document.removeEventListener("visibilitychange", hidden);
    document.removeEventListener("freeze", flush);
  };
}

// A sleeping computer may wake without changing network or window visibility.
// Use wall time because performance.now() can pause during system sleep.
export function onWorkspaceWake(wake: () => void) {
  let last = Date.now();
  let resumed = -Infinity;
  const check = (forced = false) => {
    const now = Date.now();
    const suspended = now - last >= 30000;
    last = now;
    if ((!forced && !suspended) || (now >= resumed && now - resumed < 1000))
      return;
    resumed = now;
    wake();
  };
  const tick = () => {
    if (!document.hidden) check();
  };
  const resume = () => check(true);
  const show = (event: PageTransitionEvent) => check(event.persisted);
  const timer = window.setInterval(tick, 10000);
  window.addEventListener("pageshow", show);
  window.addEventListener("focus", tick);
  document.addEventListener("visibilitychange", tick);
  document.addEventListener("resume", resume);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("pageshow", show);
    window.removeEventListener("focus", tick);
    document.removeEventListener("visibilitychange", tick);
    document.removeEventListener("resume", resume);
  };
}
