import "./styles.css";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "../convex/_generated/api";
import { App } from "./App";
import { ErrorBoundary, rootErrors } from "./sentry";

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);

createRoot(document.getElementById("root")!, rootErrors).render(
  <StrictMode>
    <ErrorBoundary fallback={<p className="crashed">This page broke. Please reload it. Nothing was booked.</p>}>
      <ConvexAuthProvider
        client={convex}
        api={{ refreshSession: api.auth.refreshSession, signOut: api.auth.signOut, isAuthenticated: api.auth.isAuthenticated }}
      >
        <App />
      </ConvexAuthProvider>
    </ErrorBoundary>
  </StrictMode>,
);
