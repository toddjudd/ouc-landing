// PostHog is loaded by the snippet in public/index.html (absent in local development).
interface Window {
  posthog?: {
    capture: (event: string, properties?: Record<string, unknown>) => void;
  };
}
