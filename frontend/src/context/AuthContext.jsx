import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api, tokens } from "../lib/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!tokens.access) {
        setLoading(false);
        return;
      }
      try {
        const me = await api("/auth/me/");
        localStorage.setItem("ma_user", JSON.stringify(me));
        setUser(me);
      } catch (err) {
        if (err?.network || err?.status === 0) {
          // Offline — keep the session alive on the last known profile
          // so the app still opens (POS keeps working via its caches).
          try {
            const cached = localStorage.getItem("ma_user");
            if (cached) setUser(JSON.parse(cached));
          } catch {
            /* corrupt cache — stay logged out */
          }
        } else {
          tokens.clear();
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      async login(login_code, password) {
        const data = await api("/auth/login/", {
          method: "POST",
          body: { login_code, password },
          auth: false,
        });
        return value.acceptSession(data);
      },
      // Adopt a session payload ({tokens, user}) already issued by the
      // server — the branch→employee switch gets one without a
      // password round-trip.
      acceptSession(data) {
        tokens.set(data.tokens);
        localStorage.setItem("ma_user", JSON.stringify(data.user));
        setUser(data.user);
        return data.user;
      },
      signup(formData) {
        return api("/auth/signup/", { method: "POST", body: formData, auth: false });
      },
      async refreshUser() {
        const me = await api("/auth/me/");
        localStorage.setItem("ma_user", JSON.stringify(me));
        setUser(me);
      },
      logout() {
        tokens.clear();
        Object.keys(sessionStorage)
          .filter((k) => k.startsWith("ma_branch_"))
          .forEach((k) => sessionStorage.removeItem(k));
        setUser(null);
      },
    }),
    [user, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
