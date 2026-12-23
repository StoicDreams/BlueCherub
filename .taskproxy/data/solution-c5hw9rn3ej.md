---
id: "c5hw9rn3ej"
type: "solution"
name: "Save edits from the moment a project shows"
tags:
  - "status:in-review"
  - "problem:edits-made-while-a-project-opens-are-lost"
order: "N"
created: "2026-12-23T03:38:34Z"
updated: "2026-12-23T03:38:34Z"
---

## Summary

Edits count as soon as the drawing is in the editors, and a rename reaches every scene. The line about browser storage under the project's name is there from the start, so the first save moves nothing.

## Testing

- Start a new project and import a drawing. The stage should stay where it is when **Saved in this browser** appears.
- Continue a saved project, rename a part right away, reload, and check that its keys still move it.
