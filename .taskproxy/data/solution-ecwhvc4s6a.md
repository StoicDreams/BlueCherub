---
id: "ecwhvc4s6a"
type: "solution"
name: "Make loading an undo step"
tags:
  - "status:in-review"
  - "problem:loading-a-drawing-or-sample-over-unsaved-work-can-t-be-undone"
order: "J"
created: "2026-12-22T23:23:12Z"
updated: "2026-12-22T23:23:12Z"
---

## Summary

Make loading an undo step.

## Testing

Load the sample over changed work on each tab, then press Undo. The Animate tab's sample now opens on the Rig tab too, so its drawing is undone there. New tests cover this.
