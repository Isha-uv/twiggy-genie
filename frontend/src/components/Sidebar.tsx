import { useState } from "react";
import { ShoppingCart, ShieldCheck, Package, Trash2, Clock, AlertTriangle } from "lucide-react";
import type { CartData, OrderData, UserProfile } from "../api";

interface Props {
  profile: UserProfile;
  cart: CartData | null;
  orders: OrderData[];
  onUpdateProfile: (p: Partial<UserProfile>) => Promise<void>;
  onClearCart: () => Promise<void>;
  onUpdateQty: (dishId: string, qty: number) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export default function Sidebar({
  profile,
  cart,
  orders,
  onUpdateProfile,
  onClearCart,
  onUpdateQty,
  onCancelOrder,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [city, setCity] = useState(profile.city);
  const [diet, setDiet] = useState(profile.diet);
  const [allergens, setAllergens] = useState(profile.allergens.join(", "));
  const [budget, setBudget] = useState(profile.budget);

  const saveProfile = async () => {
    await onUpdateProfile({
      city,
      diet,
      allergens: allergens.split(",").map((s) => s.trim()).filter(Boolean),
      budget: Number(budget),
    });
    setEditing(false);
  };

  const activeOrder = orders[0];

  return (
    <aside className="w-full lg:w-96 bg-white border-l border-slate-200 flex flex-col h-full overflow-y-auto">
      {/* Guardrail Profile Card */}
      <div className="p-4 border-b border-slate-100">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Safety & Diet Profile
          </h2>
          <button
            onClick={() => setEditing(!editing)}
            className="text-xs text-orange-600 font-medium hover:underline cursor-pointer"
          >
            {editing ? "Cancel" : "Edit"}
          </button>
        </div>

        {!editing ? (
          <div className="flex flex-wrap gap-1.5 text-xs">
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
              📍 {profile.city}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium uppercase">
              {profile.diet}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
              Budget: ₹{profile.budget}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700">
              No: {profile.allergens.length ? profile.allergens.join(", ") : "None"}
            </span>
          </div>
        ) : (
          <div className="space-y-2 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="px-2 py-1.5 rounded border border-slate-200"
              >
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as any)}
                className="px-2 py-1.5 rounded border border-slate-200"
              >
                {DIETS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <input
              value={allergens}
              onChange={(e) => setAllergens(e.target.value)}
              placeholder="Allergens (e.g. peanuts, dairy)"
              className="w-full px-2 py-1.5 rounded border border-slate-200"
            />
            <div className="flex gap-2">
              <input
                type="number"
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="flex-1 px-2 py-1.5 rounded border border-slate-200"
              />
              <button
                onClick={saveProfile}
                className="px-3 py-1.5 rounded bg-orange-500 text-white font-medium cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live Cart Panel */}
      <div className="p-4 border-b border-slate-100 flex-1">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
            <ShoppingCart className="w-4 h-4 text-orange-500" />
            Live Cart {cart && cart.item_count > 0 ? `(${cart.item_count})` : ""}
          </h2>
          {cart && cart.items.length > 0 && (
            <button
              onClick={onClearCart}
              className="text-xs text-slate-400 hover:text-red-500 flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>

        {!cart || cart.items.length === 0 ? (
          <p className="text-xs text-slate-400 bg-slate-50 rounded-xl p-4 text-center">
            Cart is empty. Ask Genie to find dishes and add them here!
          </p>
        ) : (
          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-600 flex items-center justify-between">
              <span>{cart.restaurant_name}</span>
              <span className="flex items-center gap-1 text-slate-500">
                <Clock className="w-3 h-3" /> ~{cart.estimated_minutes} min
              </span>
            </div>

            <div className="space-y-2">
              {cart.items.map((item) => (
                <div
                  key={item.dish_id}
                  className="flex items-center justify-between bg-slate-50 p-2.5 rounded-lg text-xs"
                >
                  <div>
                    <p className="font-medium text-slate-800">{item.name}</p>
                    <p className="text-slate-500">₹{item.price} each</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                      className="w-6 h-6 rounded bg-white border border-slate-200 font-bold cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-4 text-center font-semibold">{item.quantity}</span>
                    <button
                      onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                      className="w-6 h-6 rounded bg-white border border-slate-200 font-bold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {cart.warnings.length > 0 && (
              <div className="space-y-1">
                {cart.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-1.5 text-[11px] bg-amber-50 border border-amber-200 text-amber-800 p-2 rounded-lg"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 flex justify-between text-sm font-bold text-slate-900">
              <span>Total</span>
              <span>₹{cart.total_amount}</span>
            </div>
          </div>
        )}
      </div>

      {/* Live Order Tracker (G3) */}
      {activeOrder && (
        <div className="p-4 bg-slate-50/70">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-indigo-600" />
              Live Order
            </h2>
            <span className="text-[11px] font-mono text-slate-500">{activeOrder.order_id}</span>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2 text-xs">
            <div className="flex justify-between font-medium">
              <span>{activeOrder.restaurant_name}</span>
              <span>₹{activeOrder.total_amount}</span>
            </div>

            <div className="flex items-center justify-between">
              <span
                className={`px-2 py-0.5 rounded-full font-semibold text-[11px] ${
                  activeOrder.status === "CANCELLED"
                    ? "bg-red-100 text-red-700"
                    : activeOrder.status === "DELIVERED"
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-indigo-100 text-indigo-700"
                }`}
              >
                {activeOrder.status.replace(/_/g, " ")}
              </span>

              {["PLACED", "ACCEPTED", "PREPARING"].includes(activeOrder.status) && (
                <button
                  onClick={() => onCancelOrder(activeOrder.order_id)}
                  className="text-red-600 hover:underline font-medium cursor-pointer"
                >
                  Cancel Order
                </button>
              )}
            </div>

            {activeOrder.status !== "CANCELLED" && (
              <div className="grid grid-cols-5 gap-1 pt-1">
                {STAGES.map((st, idx) => {
                  const activeIdx = STAGES.indexOf(activeOrder.status);
                  return (
                    <div
                      key={st}
                      className={`h-1.5 rounded-full ${
                        idx <= activeIdx ? "bg-indigo-500" : "bg-slate-200"
                      }`}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}