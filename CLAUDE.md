# Parti: repo working rules

- Thin deps. Add no npm package without Kelvin's go.
- TypeScript throughout.
- No network on hover or on any continuous pointer or move event. Hover is feature-state only. `src/noNetworkOnHover.test.ts` guards this.
- Planning data is Vicmap Planning zone and overlay codes only. No schedule numbers.
- Never invent data. When an external endpoint fails, abort or fall back, and surface the failure.
- Credit State of Victoria (CC BY 4.0) in the UI.
- No ordinance text in the app. No VicPlan PDF scraping.
- No paid basemaps or aerials.
- SPEC.md is the checklist. Keep it current.
- One draft PR per slice. Never merge without Kelvin's explicit go.
- Run `npm test` and `npm run typecheck` before every commit.
- Commit author: `kchaisor <90892471+kchaisor@users.noreply.github.com>`.
