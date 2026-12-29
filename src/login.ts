/** The new workshop's sign-in, shown once to its owner. Kept in this tab only. */
import { useSyncExternalStore } from "react";

export interface Login {
  username: string;
  password: string;
}

const SLOT = "doorbell.new-login";
const listeners = new Set<() => void>();
let current: Login | null | undefined;

function read(): Login | null {
  if (current === undefined) {
    try {
      current = JSON.parse(sessionStorage.getItem(SLOT) ?? "null") as Login | null;
    } catch {
      current = null;
    }
  }
  return current;
}

export function keepLogin(login: Login | null): void {
  current = login;
  try {
    if (login) sessionStorage.setItem(SLOT, JSON.stringify(login));
    else sessionStorage.removeItem(SLOT);
  } catch {
    // Shown from memory instead.
  }
  listeners.forEach((listener) => listener());
}

export const useNewLogin = (): Login | null =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
