---
id: "sfk1sg930m"
type: "solution"
name: "A Scene tab for several characters and scenes"
tags:
  - "status:in-review"
  - "problem:a-project-can-hold-only-one-character-and-nothing-saves"
order: "L"
created: "2026-12-23T01:40:00Z"
updated: "2026-12-23T01:40:00Z"
---

## Summary

The studio's **Scene** tab puts characters, props, and backgrounds on a stage, places and layers them, moves them over time, and keeps several scenes in a project. The Rig and Animate tabs work on whoever is selected. The whole scene exports as a video or frames. This is step 5 of the [Project Format](/1de5fd46-aa0d-4fb0-81ba-17b56c7b8173) page.

## Testing

- Load the sample, open **Scene**, and import a background. The stage should become 1920 × 1080 with him on it.
- In a new project, press **Blue Cherub sample** on the Rig tab, open **Scene**, and press **Play**. He should move, and so should another one from **Add Blue Cherub**.
- **Duplicate** him, **Flip** the copy, and drag both into place.
- Press **Start moving here**, go to a later frame, and drag. Play it, then **Flip** halfway through.
- Select one of them and press **Animate**. Only that one should get the keys you add.
- Rename a part with **Edit rig**, and check that both copies still move.
- Add, copy, reorder, and delete scenes, and undo the deletion.
- Export the scene as an MP4.
