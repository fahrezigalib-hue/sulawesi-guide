// Browser runtime for open agentic websites (MVP profile 0.3).
// Executes a published, data-only agent network in the page: validates the
// manifest + network definition, runs the front agent, delegates to internal
// agents, dispatches registered site actions (writes need visitor confirm),
// and talks to any OpenAI-compatible router with the visitor's own key
// (BYOK). With no key it falls back to a deterministic offline engine so the
// site still works; the UI labels which mode answered.

export function validateSite(manifest, network) {
  const errors = [];
  if (!manifest || !Array.isArray(manifest.networks) || !manifest.networks.length)
    errors.push("manifest.networks must list at least one network");
  const entry = manifest?.networks?.[0];
  if (entry && (!entry.name || !entry.front_man || !entry.hocon))
    errors.push("manifest network entry needs name, front_man and hocon");
  if (!network || !Array.isArray(network.tools) || !network.tools.length)
    errors.push("network.tools must list at least one agent");
  const names = new Set();
  for (const a of network?.tools || []) {
    if (!a.name) errors.push("every agent needs a name");
    if (names.has(a.name)) errors.push(`duplicate agent name: ${a.name}`);
    names.add(a.name);
    if (!a.function?.description) errors.push(`agent ${a.name} needs function.description`);
    if (!a.instructions) errors.push(`agent ${a.name} needs instructions`);
  }
  if (entry && !names.has(entry.front_man))
    errors.push(`front_man "${entry.front_man}" is not an agent in the network`);
  for (const a of network?.tools || [])
    for (const t of a.tools || [])
      if (typeof t === "string" && !names.has(t) && !/^https?:\/\//.test(t))
        errors.push(`agent ${a.name} references unknown agent/tool: ${t}`);
  if (!network?.metadata?.description) errors.push("network.metadata.description is required");
  return { ok: errors.length === 0, errors };
}

function expandInstructions(network, agent) {
  const repl = network.commondefs?.replacement_strings || {};
  return agent.instructions.replace(/\{(\w+)\}/g, (m, k) => repl[k] ?? m);
}

const actionToolName = (name) => "website_" + name;

export class AgentRuntime {
  constructor({ manifest, network, actions = [], llm = null, onEvent = () => {}, confirmWrite = async () => true, fetchImpl = (...a) => fetch(...a) }) {
    const v = validateSite(manifest, network);
    if (!v.ok) throw new Error("Invalid agent site: " + v.errors.join("; "));
    this.manifest = manifest; this.network = network; this.actions = actions;
    this.llm = llm; this.onEvent = onEvent; this.confirmWrite = confirmWrite;
    this.fetchImpl = fetchImpl;
    this.entry = manifest.networks[0];
    this.agents = new Map(network.tools.map((a) => [a.name, a]));
    this.maxSteps = network.max_steps || 12;
    this.budget = { invocations: 0, maxInvocations: 24, deadlineMs: Date.now() + 120000 };
  }

  async run(userText) {
    if (this.llm?.baseUrl && this.llm?.model && this.llm?.key) return this.runLlm(this.entry.front_man, userText, 0);
    return this.runOffline(userText);
  }

  toolsFor(agent) {
    const tools = [];
    for (const t of agent.tools || []) {
      if (typeof t === "string" && this.agents.has(t)) {
        const sub = this.agents.get(t);
        tools.push({ type: "function", function: { name: t, description: sub.function.description, parameters: sub.function.parameters || { type: "object", properties: { request: { type: "string" } }, required: ["request"] } } });
      }
    }
    for (const a of this.actions)
      tools.push({ type: "function", function: { name: actionToolName(a.name), description: a.purpose, parameters: a.parameters } });
    return tools;
  }

  async dispatch(agent, name, args, depth) {
    if (this.agents.has(name)) {
      this.onEvent({ type: "delegate", from: agent.name, to: name, request: args.request || "" });
      const answer = await this.runLlm(name, args.request || "", depth + 1);
      return { status: "succeeded", result: { answer } };
    }
    const action = this.actions.find((a) => actionToolName(a.name) === name);
    if (!action) return { status: "failed", result: { ok: false, reason: `Unknown tool ${name}` } };
    if (action.effect !== "read") {
      const approved = await this.confirmWrite(action, args);
      this.onEvent({ type: "confirm", action: action.name, args, approved });
      if (!approved) return { status: "cancelled", result: { ok: false, reason: "The visitor declined this change." } };
    }
    this.onEvent({ type: "action", action: action.name, args });
    try {
      const result = await action.handler(args || {});
      return { status: "succeeded", result };
    } catch (e) {
      return { status: "failed", result: { ok: false, reason: String(e?.message || e) } };
    }
  }

  async runLlm(agentName, userText, depth) {
    if (depth > 3) throw new Error("Delegation depth limit reached");
    if (++this.budget.invocations > this.budget.maxInvocations) throw new Error("Agent invocation budget exceeded");
    if (Date.now() > this.budget.deadlineMs) throw new Error("Execution time budget exceeded");
    const agent = this.agents.get(agentName);
    const messages = [
      { role: "system", content: expandInstructions(this.network, agent) },
      { role: "user", content: userText }
    ];
    for (let step = 0; step < this.maxSteps; step++) {
      const res = await this.fetchImpl(this.llm.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + this.llm.key },
        body: JSON.stringify({ model: this.llm.model, messages, tools: this.toolsFor(agent), tool_choice: "auto" })
      });
      if (!res.ok) throw new Error(`LLM router returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new Error("LLM router returned no message");
      messages.push(msg);
      if (!msg.tool_calls?.length) return msg.content || "";
      for (const call of msg.tool_calls) {
        let args = {};
        try { args = JSON.parse(call.function.arguments || "{}"); } catch { /* keep {} */ }
        const out = await this.dispatch(agent, call.function.name, args, depth);
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(out) });
      }
    }
    throw new Error("Agent step limit reached");
  }

  // Deterministic offline engine: routes the request to the same specialist
  // agents and site actions, grounded only in guide data. Used when the
  // visitor has not configured an LLM key yet.
  async runOffline(userText) {
    const text = userText.toLowerCase();
    const read = this.actions.find((a) => a.name === "get_guide_state");
    const state = read ? await read.handler({}) : { places: [], foods: [], itinerary: [] };
    const fmt = (n) => "Rp " + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    const parts = [];
    const wantsAdd = /\b(add|tambah|masukkan|put)\b/.test(text);
    if (wantsAdd) {
      for (const item of [...state.places, ...state.foods]) {
        const key = item.name.toLowerCase().split("(")[0].trim();
        if (text.includes(item.id.replace(/-/g, " ")) || text.includes(key) || text.includes(item.id)) {
          const action = this.actions.find((a) => a.name === "add_to_itinerary");
          this.onEvent({ type: "delegate", from: this.entry.front_man, to: "sights_agent", request: userText });
          const approved = await this.confirmWrite(action, { id: item.id });
          this.onEvent({ type: "confirm", action: action.name, args: { id: item.id }, approved });
          if (approved) {
            const r = await action.handler({ id: item.id });
            this.onEvent({ type: "action", action: action.name, args: { id: item.id } });
            parts.push(r.ok ? `Added **${item.name}** to your itinerary (running total ${r.itinerary_total}, estimates).` : r.reason);
          } else parts.push(`Okay, I did not add ${item.name}.`);
        }
      }
      if (parts.length) return parts.join("\n\n");
    }
    const foodWords = /(eat|food|coto|konro|pallubasa|pisang|seafood|makan|kuliner|restaurant|hungry|lapar)/;
    const budgetWords = /(budget|cheap|under|rp|cost|price|biaya|murah|total)/;
    const sightWords = /(see|visit|day|trip|beach|island|waterfall|history|wisata|pantai|pulau|itinerary|plan)/;
    if (foodWords.test(text)) {
      this.onEvent({ type: "delegate", from: this.entry.front_man, to: "food_agent", request: userText });
      const picks = state.foods.filter((f) => text.includes(f.id) || f.tags.some((t) => text.includes(t.split(" ")[0]))).slice(0, 3);
      const list = (picks.length ? picks : state.foods.slice(0, 3))
        .map((f) => `- **${f.name}** (${f.area}, ~${fmt(f.costIdr)}): ${f.blurb}`).join("\n");
      parts.push("From the food agent:\n" + list);
    }
    if ((sightWords.test(text) && !(foodWords.test(text) && !/(plan|day|trip|itinerary|visit|see)/.test(text))) || !parts.length) {
      this.onEvent({ type: "delegate", from: this.entry.front_man, to: "sights_agent", request: userText });
      const picks = state.places.filter((p) => text.includes(p.id.replace(/-/g, " ")) || p.tags.some((t) => text.includes(t))).slice(0, 4);
      const list = (picks.length ? picks : state.places.slice(0, 4))
        .map((p) => `- **${p.name}** (${p.area}, ${p.durationH}h, ~${fmt(p.costIdr)}): ${p.blurb}`).join("\n");
      parts.push("From the sights agent:\n" + list + "\n\nSay \"add <place> to my itinerary\" and I will put it on your plan (you confirm first).");
    }
    if (budgetWords.test(text)) {
      this.onEvent({ type: "delegate", from: this.entry.front_man, to: "budget_agent", request: userText });
      const m = text.replace(/[.,]/g, "").match(/(\d{5,})/);
      let line = `Your current itinerary totals **${state.itinerary_total}** (estimates).`;
      if (m) {
        const budget = parseInt(m[1], 10);
        line += budget >= state.itinerary_total_idr
          ? ` That fits a ${fmt(budget)} budget with ${fmt(budget - state.itinerary_total_idr)} to spare for transport and meals.`
          : ` That is over a ${fmt(budget)} budget by ${fmt(state.itinerary_total_idr - budget)}; drop the priciest day trip or swap Samalona's boat charter for Akkarena Beach.`;
      }
      parts.push("From the budget agent: " + line);
    }
    parts.push("_Offline mode: no LLM key configured, so the agents answered deterministically from the guide data. Add your own key in AI model settings for full LLM reasoning._");
    return parts.join("\n\n");
  }
}
