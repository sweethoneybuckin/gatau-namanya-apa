declare global {
  interface Window {
    chrome?: {
      webview?: {
        postMessage: (message: unknown) => void;
        addEventListener: (
          type: 'message',
          listener: (event: { data: unknown }) => void
        ) => void;
        removeEventListener: (
          type: 'message',
          listener: (event: { data: unknown }) => void
        ) => void;
      };
    };
  }
}

export interface HostMessage {
  type: string;
  payload?: unknown;
}

export function isNativeHostAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.chrome?.webview);
}

export function sendHostCommand(type: string, payload?: unknown): void {
  if (window.chrome?.webview) {
    window.chrome.webview.postMessage({ type, payload });
  }
}

export function subscribeHostMessages(
  handler: (message: HostMessage) => void
): () => void {
  const webview = window.chrome?.webview;
  if (!webview) {
    return () => {};
  }

  const listener = (event: { data: unknown }) => {
    if (event.data && typeof event.data === 'object' && 'type' in event.data) {
      handler(event.data as HostMessage);
    } else if (typeof event.data === 'string') {
      try {
        const parsed = JSON.parse(event.data);
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          handler(parsed as HostMessage);
        }
      } catch {
        // Ignore malformed host strings
      }
    }
  };

  webview.addEventListener('message', listener);
  return () => webview.removeEventListener('message', listener);
}
