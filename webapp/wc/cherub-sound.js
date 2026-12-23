"use strict";/*!
 * Blue Cherub sound: a project's sounds, where a scene plays them, and playing or mixing them in time with the frames.
 * The Scene tab sets `edit` and `editProject` (which make one change that Undo takes back) and calls `setScene()`.
 */
{
    const RATE = 48000;
    const MAX_BYTES = 25 * 1024 * 1024;
    const MAX_SECONDS = 600;
    const BARS = 400;
    const core = () => window.appCherub;
    const round = (v, digits = 2) => +v.toFixed(digits) || 0;
    const number = (value, fallback, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

    // Decoded sounds, by their bytes, so an undone or switched scene doesn't decode them again.
    const decoded = new WeakMap();
    function decode(bytes) {
        let sound = decoded.get(bytes);
        if (!sound) {
            // Decoding takes the buffer it's given, so it gets a copy.
            sound = new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes.slice().buffer).then(buffer => {
                if (buffer.duration > MAX_SECONDS) throw new Error(`it is longer than ${MAX_SECONDS / 60} minutes`);
                return { buffer, peaks: peaksOf(buffer) };
            }, () => { throw new Error('this browser cannot read it as a sound'); });
            sound.catch(() => { });
            decoded.set(bytes, sound);
        }
        return sound;
    }

    /** How loud a sound is along its length, from 0 to 1, for drawing it. */
    function peaksOf(buffer) {
        const data = buffer.getChannelData(0);
        const size = Math.max(1, Math.floor(data.length / BARS));
        return Array.from({ length: Math.min(BARS, data.length) }, (_, bar) => {
            let peak = 0;
            for (let i = bar * size; i < (bar + 1) * size; i += Math.max(1, size >> 6)) peak = Math.max(peak, Math.abs(data[i] || 0));
            return Math.min(1, peak);
        });
    }

    /** A clip as the scene has it, held to what its sound can do. Times are in seconds, on the scene's clock. */
    function timing(clip, duration, fps) {
        const from = number(clip.from, 0, 0, duration);
        const length = number(clip.length, duration - from, 0, duration - from);
        let [fadeIn, fadeOut] = [number(clip.fadeIn, 0, 0, length), number(clip.fadeOut, 0, 0, length)];
        const squeeze = fadeIn + fadeOut > length ? length / (fadeIn + fadeOut) : 1;
        [fadeIn, fadeOut] = [fadeIn * squeeze, fadeOut * squeeze];
        return { start: number(clip.frame, 0, 0, 1e6) / fps, from, length, fadeIn, fadeOut, volume: number(clip.volume, 1, 0, 2) };
    }

    /** Set clips going on an audio context: the scene's clock is at `now` when the context's is at `at`, and it stops at `end`. */
    function schedule(context, clips, { now, at, end }) {
        return clips.map(({ buffer, start, from, length, fadeIn, fadeOut, volume }) => {
            const offset = Math.max(0, now - start);
            const last = Math.min(length, end - start);
            if (offset >= last) return null;
            const gain = context.createGain();
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.connect(gain).connect(context.destination);
            const begins = at + Math.max(0, start - now);
            const loudness = time => volume * Math.min(1, fadeIn ? time / fadeIn : 1, fadeOut ? (length - time) / fadeOut : 1);
            gain.gain.setValueAtTime(loudness(offset), begins);
            for (const time of [fadeIn, length - fadeOut, length]) {
                if (time > offset) gain.gain.linearRampToValueAtTime(time === length && !fadeOut ? volume : loudness(time), begins + time - offset);
            }
            source.start(begins, from + offset, last - offset);
            return source;
        }).filter(Boolean);
    }

    webui.define("app-cherub-sound", {
        preload: 'app:cherub-project',
        props: {
            /** The clips in the scene that can be played, for drawing on a timeline: `{ id, name, frame, frames, peaks }`. */
            clips: {
                get() {
                    const t = this;
                    return (t._scene?.sounds || []).map(clip => {
                        const sound = t._ready.get(clip.sound);
                        const name = t._names().get(clip.sound) || 'Missing sound';
                        if (!sound) return { id: clip.id, name, frame: clip.frame || 0, frames: 1, peaks: [] };
                        const { duration } = sound.buffer;
                        const { from, length } = timing(clip, duration, t._scene.fps);
                        const bar = time => Math.round(time / duration * sound.peaks.length);
                        return { id: clip.id, name, frame: clip.frame || 0, frames: Math.max(1, length * t._scene.fps), peaks: sound.peaks.slice(bar(from), bar(from + length)) };
                    });
                }
            },
            /** The id of the selected clip, or null. */
            selected: {
                get() { return this._selected; }
            },
            /** True while sounds are playing. */
            sounding: {
                get() { return this._sources.length > 0; }
            },
        },
        constructor() {
            const t = this;
            const q = selector => t.template.querySelector(selector);
            t._list = q('.sounds');
            t._panel = q('.clip');
            t._input = q('input[type="file"]');
            t._fields = Object.fromEntries([...t.template.querySelectorAll('[data-field]')].map(input => [input.dataset.field, input]));
            t._status = q('.status');
            t._data = null;
            t._scene = null;
            t._selected = null;
            t._frame = 0;
            t._ready = new Map();
            t._sources = [];
            t._context = null;
            q('[data-action="import"]').addEventListener('click', () => t._input.click());
            q('[data-action="here"]').addEventListener('click', () => t._change(clip => { clip.frame = t._frame; }));
            q('[data-action="remove"]').addEventListener('click', () => {
                const id = t._selected;
                t._selected = null;
                t.edit?.(scene => { scene.sounds = scene.sounds.filter(clip => clip.id !== id); });
            });
            t._input.addEventListener('change', () => {
                const [file] = t._input.files;
                t._input.value = '';
                if (file) t.importSound(file);
            });
            Object.entries(t._fields).forEach(([name, input]) => { input.addEventListener('change', () => t._setField(name, parseFloat(input.value))); });
        },
        disconnected() {
            this.stop();
        },
        /** The project and scene to show and play. `sounds` maps each sound's id to its bytes. */
        setScene({ project, scene, sounds, used }) {
            const t = this;
            t._data = { project, sounds, used };
            t._scene = scene;
            if (!scene?.sounds?.some(clip => clip.id === t._selected)) t._selected = null;
            t._ready = new Map();
            t._decoding = Promise.all(project.sounds.map(async ({ id, name }) => {
                try {
                    const ready = t._ready;
                    ready.set(id, await decode(sounds[id]));
                } catch (ex) {
                    t._say(`${name} can't be played: ${ex?.message || ex}`);
                }
            })).then(() => {
                t._render();
                t.dispatchEvent(new CustomEvent('decoded'));
            });
            t._render();
        },
        setFrame(frame) {
            this._frame = frame;
        },
        select(id) {
            this._selected = id;
            this._render();
        },
        _names() {
            return new Map((this._data?.project.sounds || []).map(({ id, name }) => [id, name]));
        },
        /** Everything the scene plays, decoded and timed. */
        _playable() {
            const t = this;
            const { fps } = t._scene;
            return (t._scene.sounds || []).filter(clip => t._ready.has(clip.sound)).map(clip => {
                const { buffer } = t._ready.get(clip.sound);
                return { buffer, ...timing(clip, buffer.duration, fps) };
            });
        },
        /** The whole scene's sound as one stereo AudioBuffer, or null when it has none. */
        async mix() {
            const t = this;
            await t._decoding;
            const scene = t._scene;
            const clips = scene ? t._playable() : [];
            if (!clips.length) return null;
            const end = scene.frameCount / scene.fps;
            const context = new OfflineAudioContext(2, Math.ceil(end * RATE), RATE);
            schedule(context, clips, { now: 0, at: 0, end });
            return context.startRendering();
        },
        /** Wait until the scene's sounds can be played. */
        ready() {
            return this._decoding;
        },
        /** Play along with a player showing this scene, wherever it is and whenever it plays. */
        accompany(player) {
            const t = this;
            player.addEventListener('framechange', ev => { if (player.playing) t._follow(ev.detail.frame); });
            player.addEventListener('playchange', () => { if (!player.playing) t.stop(); });
        },
        /** Keep the sound with a frame that is showing now. */
        _follow(frame) {
            const t = this;
            const { fps, frameCount } = t._scene || {};
            if (!t._scene?.sounds?.length) return;
            const now = frame / fps;
            clearTimeout(t._watch);
            // The picture stops when it's scrolled out of sight or its tab is hidden, and the sound has to stop with it.
            t._watch = setTimeout(() => t.stop(), Math.max(500, 2000 / fps));
            const context = t._context ||= new AudioContext({ sampleRate: RATE });
            if (context.state === 'suspended') context.resume().catch(() => { });
            // It runs on its own clock, and starts again when the scene does or when the two drift apart.
            if (t._clock && Math.abs(context.currentTime - t._clock.at + t._clock.now - now) < 0.12 + 1 / fps) return;
            t._silence();
            t._clock = { at: context.currentTime, now };
            t._sources = schedule(context, t._playable(), { ...t._clock, end: frameCount / fps });
        },
        _silence() {
            this._sources.forEach(source => { source.stop(); });
            this._sources = [];
            this._clock = null;
        },
        stop() {
            clearTimeout(this._watch);
            this._silence();
        },
        /** Add an audio file to the project, and to the scene at this frame. */
        async importSound(file) {
            const t = this;
            const frame = t._frame;
            t._say('');
            try {
                if (file.size > MAX_BYTES) throw new Error(`it is larger than ${MAX_BYTES / 1024 / 1024} MB`);
                const bytes = new Uint8Array(await file.arrayBuffer());
                await decode(bytes);
                const { freeId, slug, titleOf, drawingPaths } = core();
                const base = slug(file.name.replace(/\.[^.]*$/, ''), 'sound');
                const extension = (file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] || 'audio').toLowerCase();
                await t.editProject?.((project, files) => {
                    const id = freeId(base, project.sounds.map(sound => sound.id));
                    const sound = { id, name: titleOf(id), file: `${id}.${extension}` };
                    project.sounds.push(sound);
                    files.set(drawingPaths.sound(sound.file), bytes);
                });
                const { project } = t._data;
                await t.addClip(project.sounds.at(-1).id, frame);
            } catch (ex) {
                t._say(`Could not import ${file.name}: ${ex?.message || ex}`);
            }
        },
        /** Play one of the project's sounds in the scene, from a frame. */
        addClip(sound, frame = this._frame) {
            const t = this;
            return t.edit?.(scene => {
                scene.sounds ||= [];
                const id = core().freeId('s1', scene.sounds.map(clip => clip.id));
                scene.sounds.push({ id, sound, frame, from: 0, length: round(t._ready.get(sound)?.buffer.duration || 0, 3) || undefined, volume: 1, fadeIn: 0, fadeOut: 0 });
                t._selected = id;
            });
        },
        _deleteSound(id) {
            return this.editProject?.((project, files) => {
                const { file } = project.sounds.find(sound => sound.id === id);
                project.sounds = project.sounds.filter(sound => sound.id !== id);
                files.delete(core().drawingPaths.sound(file));
            });
        },
        _change(change) {
            const id = this._selected;
            return this.edit?.(scene => { change(scene.sounds.find(clip => clip.id === id)); });
        },
        /** Move a clip to a frame, as dragging it on the timeline does. */
        moveClip(id, frame) {
            this._selected = id;
            return this._change(clip => { clip.frame = frame; });
        },
        _setField(name, value) {
            const t = this;
            const clip = t._scene?.sounds?.find(item => item.id === t._selected);
            const duration = t._ready.get(clip?.sound)?.buffer.duration || 0;
            if (!clip || !Number.isFinite(value) || value < 0) {
                t._say('Enter a number that is 0 or more.');
                t._render();
                return;
            }
            t._say('');
            t._change(item => {
                if (name === 'frame') item.frame = Math.min(Math.round(value), t._scene.frameCount - 1);
                else if (name === 'volume') item.volume = Math.min(2, round(value / 100, 3));
                else item[name] = round(Math.min(value, duration), 3);
                // What starts further in has less left to play.
                if (name === 'from' && duration) item.length = round(Math.min(item.length ?? duration, duration - item.from), 3);
            });
        },
        _say(message) {
            this._status.innerText = message;
            this._status.hidden = !message;
        },
        _render() {
            const t = this;
            const { el } = core();
            const { project, used = new Set() } = t._data || {};
            if (!project) return;
            t._list.replaceChildren(...project.sounds.map(({ id, name }) => el('li', {}, [
                el('span', { title: name, text: name }),
                ...(used.has(id) ? [] : [el('button', { type: 'button', 'aria-label': `Delete ${name}`, text: 'Delete', click: () => t._deleteSound(id) })]),
                el('button', { type: 'button', 'aria-label': `Add ${name}`, text: 'Add', click: () => t.addClip(id) }),
            ])));
            const clip = t._scene?.sounds?.find(item => item.id === t._selected);
            t._panel.hidden = !clip;
            if (!clip) return;
            const duration = t._ready.get(clip.sound)?.buffer.duration || clip.length || 0;
            const { from, length, volume } = timing(clip, duration, t._scene.fps);
            t._panel.querySelector('h3').innerText = t._names().get(clip.sound) || 'Missing sound';
            const values = { frame: clip.frame || 0, volume: round(volume * 100, 1), from: round(from, 2), length: round(length, 2), fadeIn: clip.fadeIn || 0, fadeOut: clip.fadeOut || 0 };
            Object.entries(t._fields).forEach(([name, input]) => { input.value = values[name]; });
        },
        shadowTemplate: `
<h2>Sounds</h2>
<ul class="sounds"></ul>
<div class="row"><button type="button" data-action="import">Import sound</button></div>
<p class="status" role="status" hidden></p>
<input type="file" accept="audio/*" aria-label="Sound file" hidden>
<div class="clip" role="group" aria-label="Selected sound" hidden>
<h3></h3>
<div class="fields">
<label>Start frame <input type="number" data-field="frame" min="0" step="1"></label>
<label>Volume (%) <input type="number" data-field="volume" min="0" max="200" step="any"></label>
<label>Skip (s) <input type="number" data-field="from" min="0" step="any"></label>
<label>Length (s) <input type="number" data-field="length" min="0" step="any"></label>
<label>Fade in (s) <input type="number" data-field="fadeIn" min="0" step="any"></label>
<label>Fade out (s) <input type="number" data-field="fadeOut" min="0" step="any"></label>
</div>
<div class="row"><button type="button" data-action="remove">Remove</button><button type="button" data-action="here">Move to this frame</button></div>
</div>
<style type="text/css">
:host {
display:block;
--sound-border:color-mix(in srgb, currentColor 25%, transparent);
}
[hidden] {
display:none !important;
}
h2, h3 {
font-size:1rem;
margin:0 0 0.5rem;
overflow-wrap:anywhere;
}
button, input {
font:inherit;
}
button {
padding:0.35rem 0.75rem;
border:1px solid var(--sound-border);
border-radius:0.35rem;
background:var(--color-background, #333);
color:var(--color-background-offset, #fff);
cursor:pointer;
}
button:focus-visible, input:focus-visible {
outline:3px solid var(--color-active, #0b78ce);
outline-offset:2px;
}
input[type="number"] {
width:100%;
box-sizing:border-box;
padding:0.3rem 0.4rem;
border:1px solid var(--sound-border);
border-radius:0.3rem;
background:var(--color-background, #333);
color:var(--color-background-offset, #fff);
}
ul {
list-style:none;
margin:0;
padding:0;
}
li {
display:flex;
gap:0.35rem;
align-items:center;
margin-bottom:0.25rem;
}
li span {
flex:1;
min-width:0;
overflow:hidden;
text-overflow:ellipsis;
white-space:nowrap;
}
li button {
padding:0.2rem 0.5rem;
}
.row {
display:flex;
flex-wrap:wrap;
gap:0.5rem;
margin-top:0.5rem;
}
.clip {
margin-top:0.75rem;
padding-top:0.75rem;
border-top:1px solid var(--sound-border);
}
.fields {
display:grid;
grid-template-columns:1fr 1fr;
gap:0.4rem;
align-items:end;
font-size:0.9em;
}
.fields > * {
min-width:0;
}
.status {
margin:0.5rem 0 0;
}
</style>
`
    });
}
