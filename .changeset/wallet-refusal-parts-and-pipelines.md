---
"@nodaro/shared": minor
"@nodaro/sdk": minor
---

What a deployment's external wallet said is now kept for a run's parts it declined, not only for a whole run. Each field below is optional and present only when the wallet said why (`reason`) or offered a next step (`offer` with `actionUrl`); a run the wallet did not decline reads exactly as before.

- `@nodaro/shared` (`@nodaro/shared/nodes`): `RunResultRowStamp.walletRefusal`, on the row of a list run's item the wallet declined.
- `@nodaro/shared` (`@nodaro/shared/workflow`): `__listWalletRefusals` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` (the editor's row-aligned copy of those refusals, never saved).
- `@nodaro/shared` (`@nodaro/shared/workflow`): `walletRefusal` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` (what the wallet said about a node's failed run, for the editor to say while the session lasts, never saved).
- `@nodaro/shared` (`@nodaro/shared/workflow`): `WALLET_REFUSAL_DATA_KEYS`, `nodeDataWithoutWalletRefusals`, `nodeWithoutWalletRefusals` and `nodesWithoutWalletRefusals`, which take what a wallet said out of the places a run writes it into node data: the node's own `walletRefusal`, `failedClipsWalletRefusal` and `__listWalletRefusals`, a list row's stamp, a Clip Pack result and its declined clips, and a failed job's credits hint (`errorHint`), which keeps only its `kind` and `code`. A value of the same name anywhere else in node data (a field of a JSON result, a List item) is the workflow's own and is kept. `stripTransientRuntimeData` now applies it, so no save stores what a wallet said: it belongs to the person who ran the run, and a saved graph is what a published app or a template hands to others. A graph without those fields is saved exactly as before, every node the same object.
- `@nodaro/shared` (`@nodaro/shared/edl`): `ClipPackFailedClip.walletRefusal` on each clip the wallet kept from being rendered, and `ClipPackOutputData.failedClipsWalletRefusal`, the first of them in the plan's order.
- `@nodaro/sdk` (`pipelines`): `PipelineRecord.walletRefusal`, on `get()` while the pipeline is under way or failed and its newest finished step is one the wallet declined.
