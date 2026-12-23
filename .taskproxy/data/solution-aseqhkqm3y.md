---
id: "aseqhkqm3y"
type: "solution"
name: "Save projects in the browser and as one file"
tags:
  - "status:in-review"
  - "problem:a-project-can-hold-only-one-character-and-nothing-saves"
order: "J"
created: "2026-12-23T00:40:00Z"
updated: "2026-12-23T00:40:00Z"
---

## Summary

The studio saves the project in the browser after each change, opens on a list of projects, and downloads one `.cherub` file. The player can play a scene with several characters, layers, and cameras from that file. Steps 1 to 4 of the [Project Format](/1de5fd46-aa0d-4fb0-81ba-17b56c7b8173) page.

## Testing

- Load the sample, change something, wait for "Saved in this browser", and reload. **Continue** should bring everything back.
- Open the same project in a second tab. It should say the project is open in another tab.
- Press **Download project**, delete the project, then open the file from the list.
- Open an older `.svg`, `.rig.json`, and `.scene.json` together from **Open project file**.
- Open the studio from another device by this computer's address, over plain http. It should open and save with no error.
