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
        setUser(await api("/auth/me/"));
      } catch {
        tokens.clear();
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
        tokens.set(data.tokens);
        setUser(data.user);
        return data.user;
      },
      signup(formData) {
        return api("/auth/signup/", { method: "POST", body: formData, auth: false });
      },
      async refreshUser() {
        setUser(await api("/auth/me/"));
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
