/**
 * Sentry, for errors in the page. Breadcrumbs and addresses are left out, because a
 * visitor's words, email and private key could be in them.
 */
import { captureException, ErrorBoundary, init, reactErrorHandler } from "@sentry/react";

const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

init({
  dsn,
  enabled: Boolean(dsn),
  environment: import.meta.env.MODE,
  maxBreadcrumbs: 0,
  beforeSend(event) {
    if (event.request?.url) event.request = { url: new URL(event.request.url).origin };
    delete event.user;
    return event;
  },
});

export const rootErrors = {
  onUncaughtError: reactErrorHandler(),
  onCaughtError: reactErrorHandler(),
  onRecoverableError: reactErrorHandler(),
};
export { ErrorBoundary };

/** A press that failed for a reason other than a plain "no". */
export function reportFailure(error: unknown, press: string): string {
  captureException(error, { tags: { press } });
  return "That didn't go through. Check your connection and try again.";
}
