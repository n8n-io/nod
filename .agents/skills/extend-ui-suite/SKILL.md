---
name: extend-ui-suite
description: Decide whether a Nod web UI regression warrants a Playwright journey and extend the existing suite when it does. Use when triaging a user-visible bug or proposing browser coverage for a core workflow.
---

## Decide whether the browser earns its cost

Identify the owner action, the observable failure, and the regression it would catch under the [repository test policy](../../../AGENTS.md#tests). Check the existing coverage for that behavior. Add browser coverage only when the outcome matters to the owner and a cheaper test could pass while the journey is broken.

- An approval that becomes actionable again after reload warrants a browser assertion. If the approval journey already reloads the card, strengthen that assertion there.
- If the failure is that the server accepts an approval twice, exercise the API and persisted state in the existing backend test. A component interaction that can be reproduced in isolation belongs in the existing component tests.
- For wording, styling, or a request to show how something looks, inspect the running interface. A recording can demonstrate a change without adding a permanent test.

## Extend the smallest relevant journey

Follow [Extend the UI suite](../../../docs/src/content/docs/contribute/checks-and-tests.md#extend-the-ui-suite) and inspect the closest spec in `tests/ui/`. Add a separate case only for a distinct action or outcome. Keep the action under test in the UI and assert the result an owner would observe.

Use the suite’s `test` fixture from `./fixtures/index.ts` for the authenticated browser, scripted model, and isolated server and database schema. Use synthetic data. Run the affected spec from the repository root, for example `pnpm test:ui tests/ui/approval.spec.ts`. Run the full suite when the change affects shared UI fixtures or harness behavior.
