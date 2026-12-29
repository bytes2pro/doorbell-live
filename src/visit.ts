/** The visitor's private key for one door. It lives in this browser and is the only way back in. */
import { useCallback, useState } from "react";

const slot = (slug: string) => `doorbell.visit.${slug}`;

function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function store(slug: string, key: string): string {
  try {
    localStorage.setItem(slot(slug), key);
  } catch {
    // Private browsing can refuse storage. The visit then lasts until the tab closes.
  }
  return key;
}

function load(slug: string): string {
  // An assistant's review link carries the key after the #. Take it out of the address bar.
  const handed = /^#visit=([\w-]{43})$/.exec(location.hash)?.[1];
  if (handed) {
    history.replaceState(null, "", location.pathname);
    return store(slug, handed);
  }
  try {
    const saved = localStorage.getItem(slot(slug));
    if (saved) return saved;
  } catch {
    // Fall through to a new key.
  }
  return store(slug, newKey());
}

export interface Visit {
  key: string;
  startOver: () => void;
}

export function useVisit(slug: string): Visit {
  const [key, setKey] = useState(() => load(slug));
  const startOver = useCallback(() => setKey(store(slug, newKey())), [slug]);
  return { key, startOver };
}
