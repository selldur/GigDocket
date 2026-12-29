/** Callback invoked when a newer Service Worker bundle is ready to activate. */
export type SwUpdateHandler = (applyUpdate: () => void) => void;

/**
 * Register the GigDocket Service Worker in production builds.
 * Returns a cleanup function that detaches listeners without leaving timers running.
 */
export function registerServiceWorker(
  onUpdateReady?: SwUpdateHandler,
): () => void {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    import.meta.env.DEV
  ) {
    return () => {};
  }

  let disposed = false;
  let activeRegistration: ServiceWorkerRegistration | null = null;
  let refreshing = false;

  const handleControllerChange = () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener(
    'controllerchange',
    handleControllerChange,
  );

  const register = async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
      });
      if (disposed) return;
      activeRegistration = registration;

      const notify = (worker: ServiceWorker | null) => {
        if (!worker || !onUpdateReady) return;
        onUpdateReady(() => {
          worker.postMessage({ type: 'SKIP_WAITING' });
        });
      };

      if (registration.waiting && navigator.serviceWorker.controller) {
        notify(registration.waiting);
      }

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (
            installing.state === 'installed' &&
            navigator.serviceWorker.controller
          ) {
            notify(installing);
          }
        });
      });
    } catch {
      // Service worker registration is progressive; fail silently if unsupported.
    }
  };

  const handleLoad = () => {
    void register();
  };

  if (document.readyState === 'complete') {
    void register();
  } else {
    window.addEventListener('load', handleLoad, { once: true });
  }

  return () => {
    disposed = true;
    window.removeEventListener('load', handleLoad);
    navigator.serviceWorker.removeEventListener(
      'controllerchange',
      handleControllerChange,
    );
    void activeRegistration;
  };
}
