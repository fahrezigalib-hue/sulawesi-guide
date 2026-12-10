// Site actions for Sulawesi Guide (manifest: actions.agentTools).
// Each action declares name, purpose, JSON Schema inputs and effect class.
// The runtime validates arguments and asks the visitor to confirm writes.
import { PLACES, FOODS, fmtIdr } from "./guide-data.js";

export function createState() {
  return { itinerary: [], budgetIdr: null };
}

export function itineraryTotal(state) {
  return state.itinerary.reduce((sum, id) => {
    const p = PLACES.find((x) => x.id === id) || FOODS.find((x) => x.id === id);
    return sum + (p ? p.costIdr : 0);
  }, 0);
}

export function createActions(state, onChange = () => {}) {
  const all = [...PLACES, ...FOODS];
  const find = (id) => all.find((x) => x.id === id);
  return [
    {
      name: "get_guide_state",
      purpose: "Read all guide places and foods, the visitor's current itinerary and budget.",
      effect: "read",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => ({
        ok: true,
        places: PLACES, foods: FOODS,
        itinerary: state.itinerary.map((id) => find(id)).filter(Boolean),
        itinerary_total_idr: itineraryTotal(state),
        itinerary_total: fmtIdr(itineraryTotal(state)),
        budget_idr: state.budgetIdr,
        note: "All prices are estimates in Indonesian rupiah. This site cannot book or take payment."
      })
    },
    {
      name: "add_to_itinerary",
      purpose: "Add one place or food (by id from get_guide_state) to the visitor's itinerary.",
      effect: "write",
      parameters: {
        type: "object",
        properties: { id: { type: "string", description: "Place or food id, e.g. fort-rotterdam, samalona, coto." } },
        required: ["id"], additionalProperties: false
      },
      handler: async ({ id }) => {
        const item = find(id);
        if (!item) return { ok: false, reason: `Unknown id "${id}". Read get_guide_state for valid ids.` };
        if (state.itinerary.includes(id)) return { ok: false, reason: `${item.name} is already in the itinerary.` };
        state.itinerary.push(id); onChange();
        return { ok: true, added: item.name, itinerary_total: fmtIdr(itineraryTotal(state)) };
      }
    },
    {
      name: "remove_from_itinerary",
      purpose: "Remove one place or food (by id) from the visitor's itinerary.",
      effect: "write",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"], additionalProperties: false
      },
      handler: async ({ id }) => {
        const i = state.itinerary.indexOf(id);
        if (i < 0) return { ok: false, reason: `"${id}" is not in the itinerary.` };
        state.itinerary.splice(i, 1); onChange();
        return { ok: true, removed: id, itinerary_total: fmtIdr(itineraryTotal(state)) };
      }
    },
    {
      name: "set_budget",
      purpose: "Set the visitor's trip budget in Indonesian rupiah.",
      effect: "write",
      parameters: {
        type: "object",
        properties: { amount_idr: { type: "integer", minimum: 0 } },
        required: ["amount_idr"], additionalProperties: false
      },
      handler: async ({ amount_idr }) => {
        state.budgetIdr = amount_idr; onChange();
        return { ok: true, budget: fmtIdr(amount_idr), itinerary_total: fmtIdr(itineraryTotal(state)) };
      }
    }
  ];
}
