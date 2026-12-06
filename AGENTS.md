# dsh-pet Repository Instructions

## Comments

- Default to no comment. Keep one only when it explains a non-obvious reason, invariant, compatibility or security boundary, or a tool-required directive that the code and types cannot express.
- Delete comments that restate names or control flow, label sections or tests, narrate history, duplicate documentation, preserve commented-out code, or instruct agents about workflow. Keep every retained comment beside the code it constrains and update it to current behavior in the present tense.
- Preserve shebangs, license notices, generated-file headers, and TypeScript, lint, coverage, i18n and test directives, plus other markers consumed by tooling. Given/When/Then markers are test structure directives and are not removable test labels. Never hand-edit generated or vendored comments; change the owning source and regenerate.
- Public API JSDoc is optional: retain only contract information not recoverable from the signature, types or nearby tests. A TODO needs a concrete owner or trigger and is removed once resolved.
- Comments are code-local rationale, not task handoffs, change logs or substitutes for documentation. Historical rationale belongs in the owning Agent Note.
