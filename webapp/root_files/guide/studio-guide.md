## Getting started

The studio has three tabs. **Rig** turns a drawing into a character with moving parts. **Animate** poses those parts on a timeline. **Scene** puts characters, props, and backgrounds together on a stage. Sign in to open the studio at [/studio](/studio). Everything in it is free.

Not ready to bring your own drawing? Press **Blue Cherub sample** on the Rig or Animate tab, and he arrives with his idle animation. He's used to it.

## Projects

<app-feature src="/img/screenshots/studio/projects.png" alt="The project list, with a Blue Cherub project ready to continue">
<h3>Saved as you work</h3>
<p>The studio saves your project in this browser a moment after each change. Next time, press <strong>Continue</strong> to pick up where you left off. <strong>Projects</strong> shows the list, where you can start a new project, open a project file, or delete one.</p>
<p><strong>Browser storage isn't a backup.</strong> Clearing your browser's data removes your projects, and anyone who uses the same browser can open them. Press <strong>Download project</strong> to keep a copy. The studio shows when you last did.</p>
</app-feature>

- A project is one `.cherub` file with your drawings, rigs, scenes, and libraries. **Open project file** opens it again, on any computer.
- Have an `.svg` with a `.rig.json` and a `.scene.json` from before? Press **Open project file** and choose them together to make them a project.
- If this browser already has a different version of a project you open, the file opens as its own copy. Nothing is replaced.
- A project can be open in one tab at a time.
- Undo steps aren't saved. They last until you close the project or the tab.

## Rig a drawing

<app-feature src="/img/screenshots/studio/rig-layers.png" alt="The Rig tab, with the Blue Cherub drawing and its layers listed beside it">
<h3>Import and pick shapes</h3>
<p>Press <strong>Import SVG</strong> and choose a drawing (up to 5 MB). Anything that could run code is removed. Every shape gets a name, from your drawing tool's labels where it has them. The studio tells you if it left out something it can't use, such as a photo. <strong>Undo</strong> brings back the drawing you had before.</p>
<p>Click a shape on the drawing or in <strong>Layers</strong>. Hold Shift or Ctrl to pick more than one. <strong>Select group</strong> moves up to the group that holds what you picked.</p>
</app-feature>

- **Group** (Ctrl+G) puts the picked shapes in a new group, and **Ungroup** (Ctrl+Shift+G) takes a group apart. Nothing moves either way. A group with a clip, mask, or filter can't be ungrouped, because that would change how it looks. Neither can a group the drawing uses elsewhere.
- **Clean up groups** removes empty groups and groups that only wrap one thing. Swap drawings are left alone.
- Type a new **Name** and press Enter to rename a shape. Names start with a letter and use letters, numbers, - and _.

<app-feature src="/img/screenshots/studio/rig-pivots.png" video="/img/screenshots/studio/rig-pivots.mp4" alt="A selected arm with its pivot dot at the shoulder, and lines joining each part to the part it hangs from" reverse>
<h3>Parts, pivots, and attachments</h3>
<p>Select a shape or group and press <strong>Make this a part</strong>. Only parts can be animated.</p>
<p>The yellow dot is the part's <strong>pivot</strong>, the point it turns around. Drag it to the joint, type X and Y, or press <strong>Suggest pivot</strong>. Choose what the part is <strong>Attached to</strong>, so it moves with that part. The purple lines show the attachments.</p>
<p>Press <strong>Test</strong> to swing the part and check its pivot and attachments.</p>
</app-feature>

<app-feature src="/img/screenshots/studio/rig-swaps.png" video="/img/screenshots/studio/rig-swaps.mp4" alt="The eyes part with two swap drawings listed: eyes open and eyes closed">
<h3>Swap drawings</h3>
<p>For things that change instead of bend, like eyes open and closed, put each version in its own group inside one part. Select the part and press <strong>Use its groups as swaps</strong>.</p>
<p>The drawing marked <strong>At rest</strong> shows by default. Click a drawing's name to see it on the stage, use <strong>Use at rest</strong> to change the default, and <strong>Remove</strong> or <strong>Stop swapping</strong> to undo it.</p>
</app-feature>

To use the rig somewhere else, press **Download rig**. You get two files, `name.svg` and `name.rig.json`. Keep them together. **Open rig** loads both into this project.

## Animate

<app-feature src="/img/screenshots/studio/animate-timeline.png" video="/img/screenshots/studio/animate-timeline.mp4" alt="The Animate tab, with a timeline of keys for each part below the drawing" reverse>
<h3>The timeline</h3>
<p>Open the <strong>Animate</strong> tab. It uses the rig from the Rig tab. Rename a part there and its keys follow. Remove a part and its keys wait, in case it comes back. Each part has a lane, and each diamond is a <strong>key</strong>: a value the part has at that frame. Between keys, the studio fills in the motion.</p>
<p>Drag the frame slider, use the arrow buttons, or click a key to jump to it. Set <strong>Frames per second</strong> and <strong>Length</strong>. <strong>Animate on twos</strong> holds each pose for two frames, for a hand-drawn look.</p>
</app-feature>

<app-feature src="/img/screenshots/studio/animate-pose.png" video="/img/screenshots/studio/animate-pose.mp4" alt="The rotate tool aiming Blue Cherub's bow arm, with a ring around its pivot">
<h3>Pose a part</h3>
<p>Click a part on the drawing or in <strong>Parts</strong>. Drag it to move it, or press <strong>Rotate</strong> and drag around its pivot. You can also type X, Y, Rotate, Scale, and Opacity. A part with swap drawings has a <strong>Drawing</strong> list too.</p>
<p>Every change becomes a key at the current frame, marked ◆. <strong>Key pose</strong> keys everything about the part here, and <strong>Delete keys</strong> removes its keys at this frame.</p>
</app-feature>

- **From these keys to the next** sets how the part moves toward its next key: smooth, steady, speeding up, slowing down, or hold then jump. Swap drawings always hold, then jump.
- On twos, an odd frame shows the frame before it, so a key on an odd frame appears one frame later.
- Press **Play** to watch. The values in the panel update when it stops.

<app-feature src="/img/screenshots/studio/animate-library.png" video="/img/screenshots/studio/animate-library.mp4" alt="The library with a saved pose called Aim and a saved action called Flap" reverse>
<h3>Reuse poses and actions</h3>
<p>Open <strong>Library</strong>. Name a pose and press <strong>Save pose</strong> to keep the pose at this frame, for the whole character or just the selected part and what's attached to it. <strong>Apply</strong> keys it at any frame.</p>
<p>An <strong>action</strong> is motion between two frames, like a wing flap. Set <strong>From frame</strong> and <strong>To frame</strong>, save it, then <strong>Insert</strong> it at the current frame as many times as you like. The scene gets longer if it needs to.</p>
</app-feature>

To use the scene somewhere else, press **Download scene** for `name.scene.json`, which includes your library. **Open scene** loads it onto this project's rig.

## Build a scene

<app-feature src="/img/screenshots/studio/scene-stage.png" alt="The Scene tab, with two Blue Cherubs facing each other in a park at night">
<h3>Fill the stage</h3>
<p>Open the <strong>Scene</strong> tab. Choose <strong>Character</strong>, <strong>Prop</strong>, or <strong>Background</strong>, then press <strong>Import drawing</strong>. Pick an <code>.svg</code>, with its <code>.rig.json</code> if it has one. A background goes behind everyone and fills the stage. <strong>Add</strong> puts a drawing on the stage again, in this scene or another.</p>
<p>Click someone to select them, then drag them into place. Set <strong>Size</strong>, <strong>Rotate</strong>, and <strong>Opacity</strong> beside the stage. <strong>Forward</strong> and <strong>Backward</strong> change who is in front, and <strong>Flip</strong> turns them to face the other way.</p>
</app-feature>

- **Move across the stage:** press **Start moving here** at the first frame, go to another frame, and drag. From then on, each change is a key at the frame you're on. **Stop moving** leaves them standing where they are now.
- **Flip** partway through turns them on the spot, from that frame on.
- **Pass someone:** change **Layer** partway through. A higher layer stands in front.
- **Edit rig** and **Animate** open the other tabs on whoever is selected. **Working on** at the top of those tabs switches between them.
- Copies of a drawing share its rig, but each has its own keys. Rename a part, and its keys follow in every copy and every scene.
- Importing on the Rig tab replaces the drawing you're working on. To add another one, import it on the Scene tab.
- **New scene** adds an empty one with the same stage, and **Copy** repeats the one you have. **Earlier** and **Later** put them in order.
- **Undo** on the Scene tab goes back as far as your last change on another tab. Switching characters clears the other tabs' undo steps.
- Under **Stage**, pick a size and a background color. Everything on the stage is scaled to fit.

### Cameras

<app-feature src="/img/screenshots/studio/scene-cameras.png" alt="A tall camera's frame on a wide stage, with its middle, zoom, and keys beside it" reverse>
<h3>Choose what the audience sees</h3>
<p>Every scene starts with one camera that shows the whole stage. Under <strong>Cameras</strong>, pick a <strong>Shape</strong> (wide, tall, or square) and press <strong>Add camera</strong>. Select a camera to see its frame, then drag on the stage to aim it, or type its <strong>Zoom</strong>.</p>
<p>To pan or zoom, press <strong>Start moving here</strong>, go to another frame, and aim it again. <strong>View</strong> above the stage looks through a camera, so you see just what it will export.</p>
</app-feature>

- One scene can have a wide camera for YouTube and a tall one for Shorts. Choose which to use when you export.
- At zoom 1, a camera shows as much of the stage as fits its shape. Zoom 2 shows half as much, twice as large.
- A new scene gets the same cameras, not aimed at anything yet.
- Select someone on the stage list to go back to moving the cast.

### Sound

<app-feature src="/img/screenshots/studio/scene-sound.png" alt="Two sounds drawn on the scene's timeline, with the selected one's volume, length, and fades beside it">
<h3>Put sounds in time with the picture</h3>
<p>Go to the frame where a sound should start, and press <strong>Import sound</strong> under <strong>Sounds</strong>. It appears on the timeline, with its loudness drawn in it. Drag it to move it. <strong>Add</strong> plays the same sound again at the frame you're on.</p>
<p>Click a sound on the timeline to set its <strong>Volume</strong>, how much of its start to <strong>Skip</strong>, its <strong>Length</strong>, and its <strong>Fade in</strong> and <strong>Fade out</strong>.</p>
</app-feature>

- Sounds play with the scene on the Scene tab and on the Animate tab, so you can match a mouth to a voice.
- Use any audio file your browser can play, such as MP3, WAV, or M4A, up to 25 MB and 10 minutes.
- A sound stops at the scene's last frame. Sounds don't carry over into the next scene.
- **Delete** takes a sound out of the project. It's there once no scene uses the sound.

## Export

<app-feature src="/img/screenshots/studio/animate-export.png" alt="The export panel with MP4 video chosen at 720p, showing the size and length">
<h3>Video or frames</h3>
<p>Open <strong>Export: video or frames</strong> on the Animate tab to export one character by itself, or <strong>Export the scene</strong> on the Scene tab for everything on the stage. Choose <strong>MP4 video</strong> for YouTube, TikTok, and Instagram, or <strong>PNG frames</strong> for a zip with one image per frame. Pick a <strong>Size</strong> (360p to 4K), and a <strong>Background</strong> color. PNG frames can have a transparent background instead.</p>
<p>Press <strong>Export</strong>. Each frame is drawn in your browser, so nothing is uploaded. <strong>Cancel</strong> stops it.</p>
</app-feature>

- A scene's video is the shape of the **Camera** you choose, so export it once for each camera you need. A character's is the shape of its drawing.
- **Size** is the shorter side: 1080p is 1920 × 1080 when wide, and 1080 × 1920 when tall.
- MP4 export needs a browser that can make H.264 video, such as current Chrome, Edge, or Safari, on a secure (https) page. PNG frames work everywhere.
- A scene's video includes its sounds. PNG frames come with them as a `.wav` file in the zip.
- Some browsers can't make AAC, the sound most apps expect, such as Chromium on Linux. The video then uses Opus and says so. If an app won't play it, export in Chrome or Edge on Windows or a Mac.

## Keyboard shortcuts

| Keys | Where | Does |
|---|---|---|
| Ctrl+Z | All tabs | Undo |
| Ctrl+Shift+Z or Ctrl+Y | All tabs | Redo |
| Ctrl+G | Rig | Group the selection |
| Ctrl+Shift+G | Rig | Ungroup |
| Escape | Rig | Clear the selection |
| , and . | Animate, Scene | Previous and next frame |
| Space | Animate, Scene | Play or pause |
| K | Animate, Scene | Key the selected part, or the selected character's place, or the selected camera |
| Delete | Animate | Delete the selected part's keys at this frame |

Click the drawing first, so the shortcuts reach the studio.

## Files

| File | What it holds |
|---|---|
| `name.cherub` | The whole project: every drawing, rig, scene, sound, and library. This is the one to keep. |
| `name.svg` | Your drawing, with the groups and names you gave it. Your original file is never changed. |
| `name.rig.json` | Parts, pivots, attachments, and swap drawings. |
| `name.scene.json` | Frame rate, length, every key, and your library of poses and actions. |
| `name.mp4`, `name-frames.zip` | Exports: the video, or one PNG per frame with the sound as a `.wav`. |

## Good to know

- The Blue Cherub character is free for personal, non-monetized projects. Your own drawings and animations are yours.
- Keys past the last frame still shape the motion, but the timeline doesn't show them.
