# Sulawesi Guide — an open agentic website

A multi-agent travel concierge for Makassar and South Sulawesi, Indonesia,
published as an **open agentic website** following the
[minimum viable specification for a worldwide agentic web](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)
(MVP profile 0.3). Built for the Open Agentic Web Challenge
(Cognizant / MIT NANDA / Mozilla / AWS).

## What it is

One public page, four agents, zero server:

- **`sulawesi_concierge`** (front agent) understands the request and delegates.
- **`sights_agent`** — places and day trips (Losari Beach, Fort Rotterdam,
  Samalona Island, Rammang-Rammang, Bantimurung, Malino, Tanjung Bira…).
- **`food_agent`** — Makassarese food (coto, konro, pallubasa, pisang epe…).
- **`budget_agent`** — rupiah estimates and itinerary totals.

The agents act on the page through registered **site actions**
(`get_guide_state`, `add_to_itinerary`, `remove_from_itinerary`,
`set_budget`). Writes always ask the visitor to confirm first — the runtime,
not the model, owns confirmation. An **agent trace** panel shows delegation,
action calls and consent decisions live.

## Open agentic web artifacts

| File | Role |
| --- | --- |
| `agent-manifest.json` | Public index: network name, front agent, definition location, LLM router metadata, peer policy, actions |
| `sulawesi_guide.network.json` | Resolved, data-only agent network (Neuro SAN data model, JSON serialization) |
| `links.json` | Peer-network link map (no peers linked yet; policy closed) |
| `.well-known/agent-card.json` | Optional discovery metadata |
| `runtime/agent-runtime.js` | Browser runtime: validation, agent loop, delegation, action dispatch, BYOK, limits |
| `site-actions.js` | Registered site actions with JSON Schemas and effect classes |
| `guide-data.js` | Grounding data (places, foods, price estimates) |

Peer sites can load this network by URL — `<site-base>/sulawesi_guide` —
exactly as the spec's loading protocol describes; the manifest resolves the
name to the definition above.

## Inference: bring your own key

The site host pays nothing. In **AI model settings** the visitor enters any
OpenAI-compatible router base URL, model and API key (default router metadata
points at Mozilla Otari). The key stays in the browser's localStorage and is
sent only to the chosen router — never to this site or any peer.

**No key?** The runtime falls back to a deterministic offline engine that
routes to the same specialist agents and site actions, grounded only in the
guide data, and labels itself as offline mode. The page is fully usable
either way.

## Run it

Static files, no build step:

```bash
python3 -m http.server 8080 --directory .
# open http://127.0.0.1:8080/
```

For cross-origin peer loading, host on any HTTPS static host that sends CORS
headers for the public JSON artifacts (GitHub Pages works).

## Tests

```bash
node tests/run-tests.mjs   # 24 checks: spec shape, validation, actions,
                           # offline delegation, confirmed/declined writes,
                           # LLM-path delegation with a fake router
```

## Honest limits

Prices are estimates. The site cannot book hotels, tickets or transport and
cannot take payment — it builds an itinerary plan. Peer linking is supported
by the runtime and manifest format but no partner site is linked yet.

## License

MIT. Built by Fahrezi Galib with an AI coding agent (Muse) as pair
programmer.
