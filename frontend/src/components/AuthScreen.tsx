import { useState } from "react";
import { Utensils, Sparkles } from "lucide-react";
import { apiFetch, type UserData } from "../api";

interface Props {
  onAuth: (token: string, user: UserData) => void;
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

export default function AuthScreen({ onAuth }: Props) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState("peanuts");
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "login") {
        const res = await apiFetch<{ token: string; user: UserData }>("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        onAuth(res.token, res.user);
      } else {
        const res = await apiFetch<{ token: string; user: UserData }>("/api/auth/signup", {
          method: "POST",
          body: JSON.stringify({
            name,
            email,
            password,
            city,
            diet,
            allergens: allergens.split(",").map((s) => s.trim()).filter(Boolean),
            budget: Number(budget),
          }),
        });
        onAuth(res.token, res.user);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickDemo = async () => {
    setError("");
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; userId: string; profile: any }>(
        "/api/eval/token",
        {
          method: "POST",
          body: JSON.stringify({
            city: "Bengaluru",
            diet: "veg",
            allergens: ["peanuts"],
            budget: 500,
          }),
        }
      );
      onAuth(res.token, {
        id: res.userId,
        name: "Demo Foodie",
        email: "demo@twiggy.app",
        profile: res.profile,
      });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-orange-50 to-amber-50 p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-orange-100 p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-11 h-11 rounded-xl bg-orange-500 text-white flex items-center justify-center">
            <Utensils className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Twiggy Genie</h1>
            <p className="text-xs text-slate-500">AI Food Ordering Agent powered by MCP</p>
          </div>
        </div>

        <button
          onClick={handleQuickDemo}
          disabled={loading}
          className="w-full mb-4 py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-amber-400" />
          Instant Demo (Bengaluru • Veg • No Peanuts)
        </button>

        <div className="flex gap-2 mb-4 bg-slate-100 p-1 rounded-xl text-sm">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`flex-1 py-1.5 rounded-lg font-medium cursor-pointer ${
              mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
            }`}
          >
            Log In
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`flex-1 py-1.5 rounded-lg font-medium cursor-pointer ${
              mode === "signup" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
            }`}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === "signup" && (
            <input
              required
              placeholder="Full Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
            />
          )}
          <input
            required
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder="Password (min 6 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
          />

          {mode === "signup" && (
            <div className="grid grid-cols-2 gap-2">
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as any)}
                className="px-3 py-2 rounded-lg border border-slate-200 text-sm"
              >
                {DIETS.map((d) => (
                  <option key={d} value={d}>
                    Diet: {d}
                  </option>
                ))}
              </select>
              <input
                placeholder="Allergens (comma-sep)"
                value={allergens}
                onChange={(e) => setAllergens(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 text-sm"
              />
              <input
                type="number"
                placeholder="Budget (₹)"
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="px-3 py-2 rounded-lg border border-slate-200 text-sm"
              />
            </div>
          )}

          {error && <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-medium text-sm transition cursor-pointer"
          >
            {loading ? "Please wait..." : mode === "login" ? "Log In" : "Create Account"}
          </button>
        </form>
      </div>
    </div>
  );
}