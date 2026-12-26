import { useEffect, useRef, useState } from "react";
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  RotateCcw,
  LogOut,
  Utensils,
  Bell,
} from "lucide-react";
import {
  API_URL,
  apiFetch,
  streamChat,
  type CartData,
  type OrderData,
  type ToolTraceItem,
  type UserData,
  type UserProfile,
} from "./api";
import AuthScreen from "./components/AuthScreen";
import ToolTrace from "./components/ToolTrace";
import Sidebar from "./components/Sidebar";

interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  tools?: ToolTraceItem[];
}

const QUICK_PROMPTS = [
  "Order something spicy under ₹300 arriving in 30 mins",
  "Kuch light aur tasty batao ₹250 ke andar",
  "Show me top rated restaurants near me",
  "What's my usual order?",
];

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("twiggy_token"));
  const [user, setUser] = useState<UserData | null>(() => {
    const raw = localStorage.getItem("twiggy_user");
    return raw ? JSON.parse(raw) : null;
  });

  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hi! I'm **Genie**, your Twiggy food ordering assistant. Tell me what you're craving (English or Hinglish), or tap the mic to order by voice!",
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [cart, setCart] = useState<CartData | null>(null);
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [listening, setListening] = useState(false);
  const [voiceOut, setVoiceOut] = useState(false);

  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const loadCartAndOrders = async (authToken: string) => {
    try {
      const [cartRes, ordersRes] = await Promise.all([
        apiFetch<CartData>("/api/cart", {}, authToken),
        apiFetch<{ orders: OrderData[] }>("/api/orders", {}, authToken),
      ]);
      setCart(cartRes);
      setOrders(ordersRes.orders);
    } catch {
      // token may have expired
    }
  };

  useEffect(() => {
    if (!token) return;
    loadCartAndOrders(token);

    // G3: Live order tracking pushed into chat via SSE
    const es = new EventSource(`${API_URL}/api/orders/stream?token=${encodeURIComponent(token)}`);
    es.onmessage = (ev) => {
      try {
        const update = JSON.parse(ev.data);
        setOrders((prev) => {
          const exists = prev.some((o) => o.order_id === update.orderId);
          if (!exists) {
            loadCartAndOrders(token);
            return prev;
          }
          return prev.map((o) =>
            o.order_id === update.orderId ? { ...o, status: update.status } : o
          );
        });

        setMessages((prev) => [
          ...prev,
          {
            id: `status-${Date.now()}-${Math.random()}`,
            role: "system",
            text: `Order ${update.orderId} (${update.restaurantName}) is now ${String(
              update.status
            ).replace(/_/g, " ")}`,
          },
        ]);
      } catch {
        // ignore
      }
    };

    return () => es.close();
  }, [token]);

  const handleAuth = (newToken: string, newUser: UserData) => {
    localStorage.setItem("twiggy_token", newToken);
    localStorage.setItem("twiggy_user", JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
  };

  const handleLogout = () => {
    localStorage.removeItem("twiggy_token");
    localStorage.removeItem("twiggy_user");
    setToken(null);
    setUser(null);
    setSessionId(undefined);
    setCart(null);
    setOrders([]);
  };

  const speak = (text: string) => {
    if (!voiceOut || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/[*#`]/g, ""));
    utter.lang = "en-IN";
    window.speechSynthesis.speak(utter);
  };

  const sendMessage = async (textToSend?: string) => {
    const content = (textToSend ?? input).trim();
    if (!content || sending || !token) return;

    setInput("");
    setSending(true);

    const userMsgId = `u-${Date.now()}`;
    const botMsgId = `a-${Date.now() + 1}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", text: content },
      { id: botMsgId, role: "assistant", text: "", tools: [] },
    ]);

    try {
      await streamChat(token, { message: content, sessionId }, (event, data) => {
        if (event === "session") {
          setSessionId(data.sessionId);
        } else if (event === "tool_start") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId
                ? {
                    ...m,
                    tools: [
                      ...(m.tools ?? []),
                      { name: data.name, args: data.args, status: "running" },
                    ],
                  }
                : m
            )
          );
        } else if (event === "tool_result") {
          const trace = data.trace;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== botMsgId) return m;
              const updated = [...(m.tools ?? [])];
              const idx = [...updated]
                .reverse()
                .findIndex((t) => t.name === trace.name && t.status === "running");
              const realIdx = idx >= 0 ? updated.length - 1 - idx : -1;
              const nextItem: ToolTraceItem = {
                name: trace.name,
                args: trace.args,
                result: trace.result,
                isError: trace.isError,
                durationMs: trace.durationMs,
                status: trace.isError ? "error" : "done",
              };
              if (realIdx >= 0) updated[realIdx] = nextItem;
              else updated.push(nextItem);
              return { ...m, tools: updated };
            })
          );
        } else if (event === "text_delta") {
          setMessages((prev) =>
            prev.map((m) => (m.id === botMsgId ? { ...m, text: m.text + data.text } : m))
          );
        } else if (event === "cart_update") {
          setCart(data.cart);
        } else if (event === "done") {
          setCart(data.cart);
          loadCartAndOrders(token);
          if (data.reply) speak(data.reply);
        } else if (event === "error") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId ? { ...m, text: `Error: ${data.error}` } : m
            )
          );
        }
      });
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === botMsgId ? { ...m, text: `Connection error: ${err.message}` } : m
        )
      );
    } finally {
      setSending(false);
    }
  };

  // Bonus: Browser Web Speech API Voice Input
  const toggleVoiceInput = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Voice input requires Chrome or Edge browser.");
      return;
    }

    if (listening) {
      setListening(false);
      return;
    }

    const rec = new SpeechRecognition();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.onresult = (e: any) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) sendMessage(transcript);
    };
    rec.start();
  };

  const resetChat = async () => {
    if (sessionId && token) {
      await apiFetch(`/api/chat/${sessionId}`, { method: "DELETE" }, token).catch(() => {});
    }
    setSessionId(undefined);
    setMessages([
      {
        id: `welcome-${Date.now()}`,
        role: "assistant",
        text: "Fresh chat started! What would you like to eat today?",
      },
    ]);
  };

  if (!token || !user) {
    return <AuthScreen onAuth={handleAuth} />;
  }

  return (
    <div className="h-screen flex flex-col bg-slate-50">
      {/* Top Navbar */}
      <header className="h-14 bg-white border-b border-slate-200 px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-orange-500 text-white flex items-center justify-center">
            <Utensils className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900">Twiggy Genie</h1>
            <p className="text-[11px] text-slate-500">MCP-Powered Ordering Agent</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setVoiceOut(!voiceOut)}
            title="Toggle voice replies"
            className={`p-2 rounded-lg border text-xs cursor-pointer ${
              voiceOut
                ? "bg-orange-50 border-orange-200 text-orange-600"
                : "border-slate-200 text-slate-500"
            }`}
          >
            {voiceOut ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            onClick={resetChat}
            title="New Chat"
            className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            onClick={handleLogout}
            title="Logout"
            className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-red-600 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main 2-Column Layout */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Left: Streaming Chat */}
        <main className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.map((m) =>
              m.role === "system" ? (
                <div key={m.id} className="flex justify-center">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-medium">
                    <Bell className="w-3.5 h-3.5" /> {m.text}
                  </span>
                </div>
              ) : (
                <div
                  key={m.id}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[85%] md:max-w-[75%] rounded-2xl px-4 py-3 text-sm ${
                      m.role === "user"
                        ? "bg-orange-500 text-white rounded-br-sm"
                        : "bg-white border border-slate-200 text-slate-800 rounded-bl-sm shadow-xs"
                    }`}
                  >
                    {m.tools && m.tools.length > 0 && <ToolTrace tools={m.tools} />}
                    <div className="whitespace-pre-wrap leading-relaxed">
                      {m.text || (sending ? "Thinking..." : "")}
                    </div>
                  </div>
                </div>
              )
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Quick Prompt Chips */}
          <div className="px-4 pb-2 flex gap-2 overflow-x-auto">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                onClick={() => sendMessage(q)}
                disabled={sending}
                className="shrink-0 text-xs px-3 py-1.5 rounded-full bg-white border border-slate-200 hover:border-orange-300 text-slate-600 cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <button
              type="button"
              onClick={toggleVoiceInput}
              title="Voice Order"
              className={`p-2.5 rounded-xl border transition cursor-pointer ${
                listening
                  ? "bg-red-500 border-red-500 text-white animate-pulse"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Genie in English or Hinglish... (e.g., spicy veg under ₹300)"
              className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-orange-400"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-4 h-4" /> Send
            </button>
          </form>
        </main>

        {/* Right: Profile + Live Cart + Live Order Tracker */}
        <Sidebar
          profile={user.profile}
          cart={cart}
          orders={orders}
          onUpdateProfile={async (patch: Partial<UserProfile>) => {
            const updated = await apiFetch<UserData>(
              "/api/auth/profile",
              { method: "PUT", body: JSON.stringify(patch) },
              token
            );
            setUser(updated);
            localStorage.setItem("twiggy_user", JSON.stringify(updated));
          }}
          onClearCart={async () => {
            const c = await apiFetch<CartData>("/api/cart", { method: "DELETE" }, token);
            setCart(c);
          }}
          onUpdateQty={async (dishId, qty) => {
            const c = await apiFetch<CartData>(
              "/api/cart/items",
              {
                method: "POST",
                body: JSON.stringify({ dish_id: dishId, quantity: qty, mode: "set" }),
              },
              token
            );
            setCart(c);
          }}
          onCancelOrder={async (orderId) => {
            await apiFetch(`/api/orders/${orderId}/cancel`, { method: "POST" }, token);
            loadCartAndOrders(token);
          }}
        />
      </div>
    </div>
  );
}