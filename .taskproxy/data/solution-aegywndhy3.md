---
id: "aegywndhy3"
type: "solution"
name: "One project file with a cast, scenes, cameras, and sounds"
tags:
  - "status:in-review"
  - "problem:a-project-can-hold-only-one-character-and-nothing-saves"
order: "C"
created: "2026-12-22T23:23:12Z"
updated: "2026-12-22T23:23:12Z"
---

## Summary

One `.cherub` project file holding drawings, scenes, and sounds, saved automatically in the browser. All seven steps are built. Saving and the Scene tab are their own solutions, and this one covers cameras and sound. The design is on the [Project Format](/1de5fd46-aa0d-4fb0-81ba-17b56c7b8173) page.

## What to check

- **Cameras:** on the Scene tab, add a tall camera, press **Start moving here**, and aim it by dragging at two frames. Choose it under **View**, and play.
- **Export:** under **Export the scene**, export once with each camera. One video is wide and one is tall.
- **Sound:** import a sound, drag it on the timeline, and set its volume and fades. It plays with the scene, on the Animate tab too.
- **Sound in the video:** export an MP4 and play it in the app you'd upload it with. Chromium on Linux makes Opus sound, and the studio says so. Chrome on Windows or a Mac makes AAC, which hasn't been tried yet.
