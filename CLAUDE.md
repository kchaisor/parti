# Parti rules

Current hand-off state: HANDOFF.md. Product asks and status: SPEC.md (Kelvin's checklist; keep current). Deps, TS-only, allowed hosts, no PDF fetching and the Vicmap credit are enforced in `src/agentRules.test.ts`; hover/sketch never touching the network in `src/noNetworkOnHover.test.ts` and `src/sketchNoNetwork.test.ts`.

- Planning data is Vicmap zone and overlay codes only. No schedule numbers, no ordinance text.
- Never invent data. When an external endpoint fails, abort or fall back, and surface the failure.
- One draft PR per slice. Never merge without Kelvin's explicit go.
- Before every commit: `npm test && npm run typecheck`.
- Commit author: `kchaisor <90892471+kchaisor@users.noreply.github.com>`.
