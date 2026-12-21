import { useState } from "react";
import type { AuthResponse } from "../../../../shared/contract.ts";

export type AccountView = "login" | "signup";

export function useSession() {
  const [session, setSession] = useState<AuthResponse | null>(null);
  const [view, setView] = useState<AccountView | null>(null);
  return { session, setSession, view, setView };
}
