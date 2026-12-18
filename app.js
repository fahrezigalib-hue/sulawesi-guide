import { PLACES, FOODS, fmtIdr } from "./guide-data.js";
import { createState, createActions, itineraryTotal } from "./site-actions.js";
import { AgentRuntime, validateSite } from "./runtime/agent-runtime.js";

const $ = (s) => document.querySelector(s);
const state = createState();
let manifest = null, network = null;

function card(item, meta) {
  const el = document.createElement("article");
  el.className = "card";
  el.innerHTML = `<h4></h4><p class="meta"></p><p class="blurb"></p>`;
  el.querySelector("h4").textContent = item.name;
  el.querySelector(".meta").textContent = meta;
  el.querySelector(".blurb").textContent = item.blurb;
  const btn = document.createElement("button");
  btn.textContent = "Add to itinerary";
  btn.onclick = () => ask(`Add ${item.name} to my itinerary`);
  el.appendChild(btn);
  return el;
}

function renderGuide() {
  $("#places").replaceChildren(...PLACES.map((p) =>
    card(p, `${p.area} · ${p.durationH}h · ~${fmtIdr(p.costIdr)} · ${p.hours}`)));
  $("#foods").replaceChildren(...FOODS.map((f) =>
    card(f, `${f.area} · ~${fmtIdr(f.costIdr)}`)));
}

function renderItinerary() {
  const list = $("#itinerary");
  if (!state.itinerary.length) {
    list.innerHTML = '<li class="empty">Nothing yet — ask the concierge to add a place.</li>';
  } else {
    list.replaceChildren(...state.itinerary.map((id) => {
      const item = [...PLACES, ...FOODS].find((x) => x.id === id);
      const li = document.createElement("li");
      li.innerHTML = `<span></span><strong></strong>`;
      li.querySelector("span").textContent = item.name;
      li.querySelector("strong").textContent = "~" + fmtIdr(item.costIdr);
      return li;
    }));
  }
  $("#itinerary-total").textContent = state.itinerary.length
    ? `Estimated total: ${fmtIdr(itineraryTotal(state))}` + (state.budgetIdr ? ` · budget ${fmtIdr(state.budgetIdr)}` : "")
    : "";
}

function addMsg(who, text, cls) {
  const el = document.createElement("div");
  el.className = "msg " + cls;
  el.innerHTML = `<span class="who"></span><span class="body"></span>`;
  el.querySelector(".who").textContent = who;
  el.querySelector(".body").textContent = text.replace(/\*\*/g, "");
  $("#chat").appendChild(el);
  $("#chat").scrollTop = $("#chat").scrollHeight;
  return el;
}

function trace(line) {
  const li = document.createElement("li");
  li.textContent = line;
  $("#trace").appendChild(li);
  $("#trace").scrollTop = $("#trace").scrollHeight;
}

function confirmWrite(action, args) {
  return new Promise((resolve) => {
    const dlg = $("#confirm-dialog");
    const item = [...PLACES, ...FOODS].find((x) => x.id === args.id);
    $("#confirm-text").textContent =
      action.name === "add_to_itinerary" && item
        ? `The agent wants to add "${item.name}" (~${fmtIdr(item.costIdr)}) to your itinerary.`
        : `The agent wants to run ${action.name} with ${JSON.stringify(args)}.`;
    const done = (v) => { dlg.close(); resolve(v); };
    $("#confirm-yes").onclick = () => done(true);
    $("#confirm-no").onclick = () => done(false);
    dlg.showModal();
  });
}

function llmSettings() {
  try { return JSON.parse(localStorage.getItem("sulawesi-guide-llm") || "null"); }
  catch { return null; }
}

async function ask(text) {
  if (!text.trim()) return;
  addMsg("You", text, "user");
  const pending = addMsg("sulawesi_concierge", "Thinking…", "agent");
  try {
    const runtime = new AgentRuntime({
      manifest, network,
      actions: createActions(state, renderItinerary),
      llm: llmSettings(),
      confirmWrite,
      onEvent: (e) => {
        if (e.type === "delegate") trace(`${e.from} → ${e.to}: ${e.request.slice(0, 80)}`);
        if (e.type === "action") trace(`action ${e.action} ${JSON.stringify(e.args)}`);
        if (e.type === "confirm") trace(`confirm ${e.action}: ${e.approved ? "approved" : "declined"}`);
      }
    });
    const answer = await runtime.run(text);
    pending.querySelector(".body").textContent = answer.replace(/\*\*/g, "");
    renderItinerary();
  } catch (e) {
    pending.querySelector(".body").textContent = "Something went wrong: " + e.message;
    trace("error: " + e.message);
  }
  $("#chat").scrollTop = $("#chat").scrollHeight;
}

async function boot() {
  renderGuide(); renderItinerary();
  [manifest, network] = await Promise.all([
    fetch("./agent-manifest.json").then((r) => r.json()),
    fetch("./sulawesi_guide.network.json").then((r) => r.json())
  ]);
  const v = validateSite(manifest, network);
  trace(v.ok
    ? `manifest + network validated: ${network.tools.length} agents, front=${manifest.networks[0].front_man}`
    : "validation errors: " + v.errors.join("; "));
  const samples = manifest.networks[0].sample_queries || [];
  $("#samples").replaceChildren(...samples.map((q) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = q;
    b.onclick = () => ask(q);
    return b;
  }));
  const saved = llmSettings();
  if (saved) {
    $("#llm-base").value = saved.baseUrl || "";
    $("#llm-model").value = saved.model || "";
    $("#llm-status").textContent = `LLM mode: ${saved.model} via ${saved.baseUrl} (key stored in this browser only).`;
  } else {
    $("#llm-status").textContent = "Offline mode: agents answer from guide data. Add a key for full LLM reasoning.";
  }
  addMsg("sulawesi_concierge",
    "Halo! I'm the Sulawesi Guide concierge. I coordinate sights, food and budget agents for Makassar and South Sulawesi. Ask me to plan a day, find coto near Losari, or add places to your itinerary.", "agent");
  const demo = new URLSearchParams(location.search).get("demo");
  if (demo === "food") ask("Where can I eat coto Makassar near Losari Beach?");
  if (demo === "plan") {
    state.itinerary.push("fort-rotterdam", "losari", "coto");
    renderItinerary();
    ask("Plan a 2-day trip under Rp 1.500.000 — what is my total budget so far?");
  }
}

$("#ask-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#ask-input").value;
  $("#ask-input").value = "";
  ask(v);
});
$("#llm-save").onclick = () => {
  const cfg = {
    baseUrl: $("#llm-base").value.trim() || "https://api.otari.ai/api/v1",
    model: $("#llm-model").value.trim() || "alibaba/qwen3.8-flash",
    key: $("#llm-key").value.trim()
  };
  if (!cfg.key) { $("#llm-status").textContent = "Add your API key first (router and model have defaults)."; return; }
  localStorage.setItem("sulawesi-guide-llm", JSON.stringify(cfg));
  $("#llm-key").value = "";
  $("#llm-status").textContent = `Saved. LLM mode: ${cfg.model} via ${cfg.baseUrl}.`;
  trace("BYOK configured: " + cfg.model);
};
$("#llm-clear").onclick = () => {
  localStorage.removeItem("sulawesi-guide-llm");
  $("#llm-status").textContent = "Key deleted. Offline mode.";
};

boot();
