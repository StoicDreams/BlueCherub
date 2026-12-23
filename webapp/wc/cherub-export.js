/*!
 * Blue Cherub export: renders a scene to an MP4 video (H.264, with WebCodecs) or a zip of PNG frames.
 * Everything runs in the browser. Frames come from a hidden app-cherub-player, so the poses are the Rust
 * evaluator's, and the browser draws each frame's SVG to a canvas, so the export looks like the preview.
 * Set `source` to a function returning `{ svg, rig, scene, name }`, or `{ scene, drawings, name, sound }` for a whole scene,
 * where `sound()` resolves to its mixed AudioBuffer or null. Call `describe()` when the scene changes.
 * Copyright © 2026 Stoic Dreams - https://www.stoicdreams.com
 */
"use strict"
{
    const HEIGHTS = [360, 720, 1080, 2160];
    const AUDIO_BITRATE = 192000;

    // ----- Small binary writers -----
    const textBytes = text => new TextEncoder().encode(text);
    function u16(v) { return [(v >>> 8) & 255, v & 255]; }
    function u32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
    function concat(parts) {
        const arrays = parts.map(p => p instanceof Uint8Array ? p : new Uint8Array(p));
        const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
        let at = 0;
        arrays.forEach(a => { out.set(a, at); at += a.length; });
        return out;
    }

    // ----- MP4 (H.264 video, with a sound track when there is sound, and the index first so it can play while downloading) -----
    function box(type, ...payload) {
        const body = concat(payload);
        return concat([u32(body.length + 8), textBytes(type), body]);
    }
    const fullBox = (type, version, flags, ...payload) => box(type, [version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255], ...payload);
    const MATRIX = [...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];

    /** An MP4's description of H.264 video. */
    const videoEntry = (description, width, height) => box('avc1',
        [0, 0, 0, 0, 0, 0], u16(1), new Uint8Array(16), u16(width), u16(height),
        u32(0x00480000), u32(0x00480000), u32(0), u16(1), new Uint8Array(32), u16(0x0018), u16(0xffff),
        box('avcC', description));

    /** An MP4's description of stereo sound: AAC with its settings in an esds box, or Opus with its header in a dOps box. */
    function audioEntry({ codec, description, sampleRate, skip }) {
        const start = [[0, 0, 0, 0, 0, 0], u16(1), new Uint8Array(8), u16(2), u16(16), u32(0), u32(sampleRate * 65536)];
        if (codec === 'opus') return box('Opus', ...start, box('dOps', [0, 2], u16(skip), u32(sampleRate), u16(0), [0]));
        const part = (tag, ...payload) => {
            const body = concat(payload);
            return concat([[tag, 0x80, 0x80, 0x80, body.length], body]);
        };
        return box('mp4a', ...start, fullBox('esds', 0, 0, part(3, u16(2), [0],
            part(4, [0x40, 0x15, 0, 0, 0], u32(AUDIO_BITRATE), u32(AUDIO_BITRATE), part(5, description)), part(6, [2]))));
    }

    /** Runs of the same value, as [count, value]. */
    function runs(values) {
        const out = [];
        for (const value of values) {
            if (out.at(-1)?.[1] === value) out.at(-1)[0]++;
            else out.push([1, value]);
        }
        return out;
    }

    /**
     * Build an MP4 from encoded H.264 samples (`{ data, key }` in order, a frame each), the avcC description from the
     * encoder, the size, and the frame rate. `audio` adds sound: `{ codec, description, sampleRate, skip, samples }`,
     * where each sample has its `data` and `duration`, and `skip` is how much of the start is the encoder warming up.
     */
    function makeMp4({ samples, description, width, height, fps, audio }) {
        const movieDuration = Math.round(samples.length * 1000 / fps);
        const tracks = [{ samples: samples.map(s => ({ ...s, duration: 1 })), scale: fps, entry: videoEntry(description, width, height), video: true }];
        if (audio) tracks.push({ samples: audio.samples, scale: audio.sampleRate, entry: audioEntry(audio), skip: audio.skip });
        // A second of each track at a time, so a player never has to read far ahead for the sound.
        const chunks = [];
        for (const track of tracks) {
            track.chunks = [];
            let time = 0;
            for (const sample of track.samples) {
                const second = Math.floor(time / track.scale);
                if (track.chunks.at(-1)?.second !== second) track.chunks.push({ second, samples: [], size: 0, video: !!track.video });
                const chunk = track.chunks.at(-1);
                chunk.samples.push(sample);
                chunk.size += sample.data.length;
                time += sample.duration;
            }
            track.length = time;
            chunks.push(...track.chunks);
        }
        chunks.sort((a, b) => a.second - b.second || b.video - a.video);
        const ftyp = box('ftyp', textBytes('isom'), u32(0x200), textBytes('isomiso2avc1mp41'));
        const trak = (track, index, base) => {
            const keyFrames = track.samples.map((s, i) => s.key ? i + 1 : 0).filter(Boolean);
            const times = runs(track.samples.map(s => s.duration));
            const stbl = box('stbl',
                fullBox('stsd', 0, 0, u32(1), track.entry),
                fullBox('stts', 0, 0, u32(times.length), ...times.flatMap(([count, value]) => [u32(count), u32(value)])),
                ...(track.video ? [fullBox('stss', 0, 0, u32(keyFrames.length), ...keyFrames.map(u32))] : []),
                fullBox('stsc', 0, 0, u32(track.chunks.length), ...track.chunks.flatMap((chunk, i) => [u32(i + 1), u32(chunk.samples.length), u32(1)])),
                fullBox('stsz', 0, 0, u32(0), u32(track.samples.length), ...track.samples.map(s => u32(s.data.length))),
                fullBox('stco', 0, 0, u32(track.chunks.length), ...track.chunks.map(chunk => u32(base + (chunk.at || 0)))));
            const minf = box('minf',
                track.video ? fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)) : fullBox('smhd', 0, 0, u16(0), u16(0)),
                box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
                stbl);
            const mdia = box('mdia',
                fullBox('mdhd', 0, 0, u32(0), u32(0), u32(track.scale), u32(track.length), u16(0x55c4), u16(0)),
                fullBox('hdlr', 0, 0, u32(0), textBytes(track.video ? 'vide' : 'soun'), u32(0), u32(0), u32(0), textBytes(`Blue Cherub ${track.video ? 'video' : 'sound'}\0`)),
                minf);
            const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(index + 1), u32(0), u32(movieDuration), u32(0), u32(0), u16(0), u16(0), u16(track.video ? 0 : 0x0100), u16(0), MATRIX, u32(track.video ? width << 16 : 0), u32(track.video ? height << 16 : 0));
            // Starts the sound after the encoder's warm-up, so it stays with the picture.
            const edits = track.video ? [] : [box('edts', fullBox('elst', 0, 0, u32(1), u32(movieDuration), u32(track.skip), u16(1), u16(0)))];
            return box('trak', tkhd, ...edits, mdia);
        };
        const moov = base => box('moov',
            fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(movieDuration), u32(0x00010000), u16(0x0100), u16(0), u32(0), u32(0), MATRIX, new Uint8Array(24), u32(tracks.length + 1)),
            ...tracks.map((track, i) => trak(track, i, base)));
        let size = 0;
        for (const chunk of chunks) {
            chunk.at = size;
            size += chunk.size;
        }
        // The index's size doesn't depend on the offsets, so build it once to measure, then again with the real ones.
        const offset = ftyp.length + moov(0).length + 8;
        return new Blob([ftyp, moov(offset), concat([u32(size + 8), textBytes('mdat')]), ...chunks.flatMap(chunk => chunk.samples.map(s => s.data))], { type: 'video/mp4' });
    }

    /** The first sound format this browser can make, as an AudioEncoder config, or null. */
    async function audioConfig(sampleRate) {
        if (typeof AudioEncoder !== 'function') return null;
        // AAC plays everywhere, but some browsers can't make it, such as Chromium on Linux.
        for (const codec of ['mp4a.40.2', 'opus']) {
            const config = { codec, sampleRate, numberOfChannels: 2, bitrate: AUDIO_BITRATE };
            const support = await AudioEncoder.isConfigSupported(config).catch(() => null);
            if (support?.supported) return config;
        }
        return null;
    }

    /** Encode an AudioBuffer for makeMp4. Resolves to null when this browser has no sound format to make. */
    async function encodeAudio(buffer, job) {
        const { sampleRate, length } = buffer;
        const config = await audioConfig(sampleRate);
        if (!config) return null;
        const samples = [];
        let description = null;
        let failure = null;
        const encoder = new AudioEncoder({
            output: (chunk, meta) => {
                if (meta?.decoderConfig?.description) {
                    const from = meta.decoderConfig.description;
                    description = ArrayBuffer.isView(from) ? new Uint8Array(from.buffer, from.byteOffset, from.byteLength).slice() : new Uint8Array(from).slice();
                }
                const data = new Uint8Array(chunk.byteLength);
                chunk.copyTo(data);
                samples.push({ data, duration: config.codec === 'opus' ? Math.round((chunk.duration || 20000) * sampleRate / 1e6) : 1024 });
            },
            error: ex => { failure = ex; },
        });
        encoder.configure(config);
        const channels = [0, 1].map(i => buffer.getChannelData(Math.min(i, buffer.numberOfChannels - 1)));
        const step = sampleRate / 10;
        try {
            for (let at = 0; at < length; at += step) {
                if (failure) throw failure;
                if (job.cancelled) throw new Error('cancelled');
                const count = Math.min(step, length - at);
                const data = new Float32Array(count * 2);
                channels.forEach((channel, i) => { data.set(channel.subarray(at, at + count), i * count); });
                const audio = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: count, numberOfChannels: 2, timestamp: Math.round(at * 1e6 / sampleRate), data });
                encoder.encode(audio);
                audio.close();
                while (encoder.encodeQueueSize > 20) await new Promise(resolve => setTimeout(resolve, 5));
            }
            await encoder.flush();
        } finally {
            if (encoder.state !== 'closed') encoder.close();
        }
        if (failure) throw failure;
        const opus = config.codec === 'opus';
        // An Opus header says how many samples to skip, in its bytes 10 and 11. AAC's settings here: low complexity, 48 kHz, stereo.
        const skip = opus ? (description?.length >= 12 ? description[10] | (description[11] << 8) : 312) : 0;
        return { codec: config.codec, description: description || new Uint8Array([0x11, 0x90]), sampleRate, skip, samples };
    }

    /** An AudioBuffer as a 16-bit stereo WAV file. */
    function makeWav(buffer) {
        const { sampleRate, length } = buffer;
        const channels = [0, 1].map(i => buffer.getChannelData(Math.min(i, buffer.numberOfChannels - 1)));
        const bytes = new Uint8Array(44 + length * 4);
        const view = new DataView(bytes.buffer);
        bytes.set(textBytes('RIFF'), 0);
        view.setUint32(4, 36 + length * 4, true);
        bytes.set(textBytes('WAVEfmt '), 8);
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 2, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 4, true);
        view.setUint16(32, 4, true);
        view.setUint16(34, 16, true);
        bytes.set(textBytes('data'), 36);
        view.setUint32(40, length * 4, true);
        for (let i = 0; i < length; i++) {
            channels.forEach((channel, c) => { view.setInt16(44 + i * 4 + c * 2, Math.round(Math.max(-1, Math.min(1, channel[i])) * 32767), true); });
        }
        return bytes;
    }

    /** H.264 profile and level for a size: High, level 4.0 up to 1080p and 5.1 above. */
    function avcCodecs(width, height) {
        const big = width * height > 1920 * 1088;
        return big ? ['avc1.640033', 'avc1.4d0033'] : ['avc1.640028', 'avc1.4d0028', 'avc1.42e01f'];
    }

    const nextFrame = () => new Promise(resolve => setTimeout(resolve, 0));

    webui.define("app-cherub-export", {
        preload: 'app:cherub-player app:cherub-project',
        props: {
            /** True while an export is running. */
            busy: {
                get() { return !!this._job; }
            },
        },
        constructor() {
            const t = this;
            const q = selector => t.template.querySelector(selector);
            t._format = q('#export-format');
            t._height = q('#export-height');
            t._camera = q('#export-camera');
            t._background = q('#export-background');
            t._transparent = q('#export-transparent');
            t._cameraLabel = q('label[for="export-camera"]');
            t._go = q('#export-go');
            t._cancel = q('#export-cancel');
            t._progress = q('progress');
            t._status = q('.export-status');
            t._size = q('.size');
            t._player = q('app-cherub-player');
            t._job = null;
            t._info = null;
            // The animator can set source before this element is upgraded, so keep a value that's already there.
            if (typeof t.source !== 'function') t.source = null;
            t._go.addEventListener('click', () => t.exportScene());
            t._cancel.addEventListener('click', () => t.cancel());
            [t._format, t._height, t._transparent, t._camera].forEach(input => { input.addEventListener('change', () => t._renderForm()); });
        },
        connected() {
            this._renderForm();
        },
        /** Tell the panel about the scene, to show the output size and length. */
        describe({ aspect, frameCount, fps, cameras = [] }) {
            const t = this;
            t._info = { aspect, frameCount, fps, cameras };
            const chosen = t._camera.value;
            t._camera.replaceChildren(...cameras.map(({ id, name }) => new Option(name, id)));
            if (cameras.some(({ id }) => id === chosen)) t._camera.value = chosen;
            t._renderForm();
        },
        _dimensions() {
            const t = this;
            const size = parseInt(t._height.value, 10) || 720;
            const camera = t._info?.cameras.find(({ id }) => id === t._camera.value);
            const aspect = camera?.aspect || (t._info?.aspect > 0 ? t._info.aspect : 1);
            // The size is the shorter side, so 1080p is 1920 × 1080 when wide and 1080 × 1920 when tall.
            const height = aspect < 1 ? size / aspect : size;
            // Video encoders need even sizes.
            const even = n => Math.max(2, Math.round(n / 2) * 2);
            return { width: even(height * aspect), height: even(height) };
        },
        _renderForm() {
            const t = this;
            const png = t._format.value === 'png';
            t._transparent.disabled = !png || !!t._job;
            if (!png) t._transparent.checked = false;
            t._background.disabled = t._transparent.checked || !!t._job;
            t._go.disabled = !!t._job || !t.source;
            const many = (t._info?.cameras.length || 0) > 1;
            t._camera.hidden = t._cameraLabel.hidden = !many;
            [t._format, t._height, t._camera].forEach(input => { input.disabled = !!t._job; });
            t._cancel.hidden = !t._job;
            t._progress.hidden = !t._job;
            const { width, height } = t._dimensions();
            const info = t._info;
            t._size.innerText = info
                ? `${width} × ${height} pixels, ${info.frameCount} frames, ${(info.frameCount / info.fps).toFixed(2)} seconds.`
                : `${width} × ${height} pixels.`;
        },
        _say(message) {
            this._status.innerText = message;
        },
        cancel() {
            if (this._job) this._job.cancelled = true;
        },
        /** Export the current scene in the chosen format. Resolves to the file's name, or null if it stopped. */
        async exportScene() {
            const t = this;
            if (t._job || typeof t.source !== 'function') return null;
            const data = t.source();
            if (!data?.scene || !(data.drawings || (data.svg && data.rig))) {
                t._say('There is no scene to export yet.');
                return null;
            }
            const job = t._job = { cancelled: false };
            t._renderForm();
            const format = t._format.value;
            const { width, height } = t._dimensions();
            const background = t._transparent.checked ? null : t._background.value;
            try {
                // A whole scene has drawings, and is seen through its first camera. A single rig has its own.
                const loaded = await (data.drawings ? t._player.loadStage({ ...data, camera: t._camera.value }) : t._player.loadData(data));
                if (!loaded.ok) throw new Error(loaded.error);
                const frames = t._player.frameCount;
                const fps = data.scene.fps;
                const canvas = new OffscreenCanvas(width, height);
                const ctx = canvas.getContext('2d', { alpha: true });
                const render = async frame => {
                    t._player.showFrame(frame);
                    await t._draw(ctx, width, height, background);
                    t._progress.value = (frame + 1) / frames;
                    t._say(`Rendering frame ${frame + 1} of ${frames}…`);
                    await nextFrame();
                    if (job.cancelled) throw new Error('cancelled');
                };
                const sound = await data.sound?.() || null;
                const file = data.drawings && t._info?.cameras.length > 1 ? `${data.name}-${t._camera.value}` : data.name;
                let name;
                let heard = '';
                if (format === 'png') {
                    const entries = [];
                    const digits = Math.max(4, String(frames - 1).length);
                    for (let frame = 0; frame < frames; frame++) {
                        await render(frame);
                        const blob = await canvas.convertToBlob({ type: 'image/png' });
                        entries.push({ name: `${file}-${String(frame).padStart(digits, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
                    }
                    if (sound) {
                        entries.push({ name: `${file}.wav`, data: makeWav(sound) });
                        heard = ` The sound is ${file}.wav in the zip.`;
                    }
                    name = `${file}-frames.zip`;
                    window.appCherub.downloadBlob(name, window.appCherub.makeZip(entries));
                } else {
                    name = `${file}.mp4`;
                    t._checkVideo();
                    const audio = sound ? await encodeAudio(sound, job) : null;
                    if (sound && !audio) heard = ' It has no sound, because this browser cannot make any. PNG frames come with it as a .wav file.';
                    if (audio?.codec === 'opus') heard = ' Its sound is Opus, because this browser cannot make AAC. If something will not play it, export in Chrome or Edge on Windows or a Mac.';
                    window.appCherub.downloadBlob(name, await t._encodeMp4({ frames, fps, width, height, canvas, render, job, audio }));
                }
                t._say(`Exported ${name} (${width} × ${height}, ${frames} frames).${heard}`);
                t.dispatchEvent(new CustomEvent('exported', { detail: { name, format, width, height, frames } }));
                return name;
            } catch (ex) {
                t._say(ex && ex.message === 'cancelled' ? 'Export cancelled.' : `Export failed: ${ex?.message || ex}`);
                return null;
            } finally {
                t._job = null;
                t._progress.value = 0;
                t._renderForm();
            }
        },
        /** Draw the hidden player's current frame onto the canvas. */
        async _draw(ctx, width, height, background) {
            const t = this;
            const clone = t._player.svgElement.cloneNode(true);
            clone.setAttribute('width', width);
            clone.setAttribute('height', height);
            const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
            try {
                const img = new Image();
                img.src = url;
                await img.decode();
                ctx.clearRect(0, 0, width, height);
                if (background) {
                    ctx.fillStyle = background;
                    ctx.fillRect(0, 0, width, height);
                }
                ctx.drawImage(img, 0, 0, width, height);
            } finally {
                URL.revokeObjectURL(url);
            }
        },
        _checkVideo() {
            // Browsers only offer video encoding to pages opened over https or localhost.
            if (!window.isSecureContext) throw new Error('Videos need a secure page. Open this site over https, or export PNG frames.');
            if (typeof VideoEncoder !== 'function') throw new Error('This browser cannot make videos. Try a current Chrome, Edge, or Safari, or export PNG frames.');
        },
        async _encodeMp4({ frames, fps, width, height, canvas, render, job, audio }) {
            let config = null;
            for (const codec of avcCodecs(width, height)) {
                const candidate = { codec, width, height, framerate: fps, bitrate: Math.round(width * height * fps * 0.12), avc: { format: 'avc' }, latencyMode: 'quality' };
                const support = await VideoEncoder.isConfigSupported(candidate);
                if (support.supported) {
                    config = candidate;
                    break;
                }
            }
            if (!config) throw new Error(`This browser cannot make an H.264 video at ${width} × ${height}. Try a smaller size, or export PNG frames.`);
            const samples = [];
            let description = null;
            let failure = null;
            const encoder = new VideoEncoder({
                output: (chunk, meta) => {
                    if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description);
                    const data = new Uint8Array(chunk.byteLength);
                    chunk.copyTo(data);
                    samples.push({ data, key: chunk.type === 'key', timestamp: chunk.timestamp });
                },
                error: ex => { failure = ex; },
            });
            encoder.configure(config);
            const frameDuration = 1e6 / fps;
            try {
                for (let frame = 0; frame < frames; frame++) {
                    await render(frame);
                    if (failure) throw failure;
                    const videoFrame = new VideoFrame(canvas, { timestamp: Math.round(frame * frameDuration), duration: Math.round(frameDuration) });
                    // A key frame every two seconds, so players can seek.
                    encoder.encode(videoFrame, { keyFrame: frame % (fps * 2) === 0 });
                    videoFrame.close();
                    // Don't let frames pile up faster than the encoder takes them.
                    while (encoder.encodeQueueSize > 4) await new Promise(resolve => setTimeout(resolve, 5));
                }
                await encoder.flush();
            } finally {
                if (encoder.state !== 'closed') encoder.close();
            }
            if (failure) throw failure;
            if (job.cancelled) throw new Error('cancelled');
            if (!description) throw new Error('The encoder gave no H.264 settings');
            if (samples.length !== frames) throw new Error(`The encoder returned ${samples.length} of ${frames} frames`);
            if (samples.some((s, i) => i && s.timestamp <= samples[i - 1].timestamp)) throw new Error('The encoder reordered frames, which this exporter does not support yet');
            return makeMp4({ samples, description, width, height, fps, audio });
        },
        shadowTemplate: `
<div class="form">
<label for="export-format">Format</label>
<select id="export-format"><option value="mp4">MP4 video (H.264)</option><option value="png">PNG frames (zip)</option></select>
<label for="export-camera" hidden>Camera</label>
<select id="export-camera" hidden></select>
<label for="export-height">Size</label>
<select id="export-height">${HEIGHTS.map(h => `<option value="${h}"${h === 720 ? ' selected' : ''}>${h === 2160 ? '4K (2160p)' : `${h}p`}</option>`).join('')}</select>
<p class="note size"></p>
<label for="export-background">Background</label>
<input type="color" id="export-background" value="#ffffff">
<label class="check"><input type="checkbox" id="export-transparent"> Transparent (PNG frames only)</label>
<div class="row"><button type="button" id="export-go" class="primary">Export</button><button type="button" id="export-cancel" hidden>Cancel</button></div>
<progress max="1" value="0" hidden aria-label="Export progress"></progress>
<p class="export-status" role="status" aria-live="polite"></p>
</div>
<app-cherub-player hidden no-controls label="Export renderer"></app-cherub-player>
<style type="text/css">
:host {
display:block;
--export-border:color-mix(in srgb, currentColor 25%, transparent);
}
[hidden] {
display:none !important;
}
.form {
display:grid;
gap:0.35rem;
}
.form > * {
min-width:0;
}
button, select, input {
font:inherit;
}
select {
width:100%;
box-sizing:border-box;
padding:0.3rem 0.4rem;
border:1px solid var(--export-border);
border-radius:0.3rem;
background:var(--color-background, #333);
color:var(--color-background-offset, #fff);
}
input[type="color"] {
width:4rem;
height:2rem;
padding:0;
border:1px solid var(--export-border);
border-radius:0.3rem;
background:transparent;
}
button {
padding:0.35rem 0.75rem;
border:1px solid var(--export-border);
border-radius:0.35rem;
background:var(--color-background, #333);
color:var(--color-background-offset, #fff);
cursor:pointer;
}
button.primary {
background:var(--color-primary, #0980a4);
color:var(--color-primary-offset, #fff);
border-color:transparent;
}
button:disabled, input:disabled, select:disabled {
opacity:0.5;
cursor:default;
}
button:focus-visible, select:focus-visible, input:focus-visible {
outline:3px solid var(--color-active, #0b78ce);
outline-offset:2px;
}
.check {
display:flex;
gap:0.4rem;
align-items:center;
}
.row {
display:flex;
gap:0.5rem;
}
progress {
width:100%;
}
p {
margin:0;
}
.note {
font-size:0.9em;
opacity:0.85;
}
/* The native look ignores the background on some systems, such as WebKitGTK, leaving light text on a light box. */
select { appearance:none; -webkit-appearance:none; cursor:pointer; background-image:linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%); background-position:right calc(0.5em + 5px) center, right 0.5em center; background-size:5px 5px; background-repeat:no-repeat; padding-right:calc(1em + 10px); }
select option, select optgroup { color:#000; background-color:#fff; }
</style>
`
    });
}
