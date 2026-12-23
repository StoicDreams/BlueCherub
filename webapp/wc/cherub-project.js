/*!
 * Blue Cherub project: the studio's project bar and project list, with autosave to this browser's own database, and
 * reading and writing .cherub project files (an ordinary zip of project.json, drawings, scenes, and sounds).
 * Set `source` to a function returning what the editors hold, and `show` to one that puts a project into them, then call
 * `changed()` after every edit.
 * Copyright © 2026 Stoic Dreams - https://www.stoicdreams.com
 */
"use strict"
{
    const PROJECT_VERSION = 1;
    const SCENE_VERSION = 2;
    const RIG_VERSION = 1;
    // Shared project files are treated as hostile, so what they can make the browser read is limited.
    const MB = 1024 * 1024;
    const MAX_FILE = 200 * MB;
    const MAX_UNPACKED = 400 * MB;
    const MAX_TEXT = 10 * MB;
    const MAX_ENTRIES = 2000;
    const MAX_NAME = 80;
    const SAVE_DELAY = 800;
    const UNTITLED = 'Untitled project';
    const UNDO_STEPS = 100;

    const core = () => window.appCherub;
    const toJson = value => JSON.stringify(value, null, 2);
    const paths = {
        svg: id => `drawings/${id}/drawing.svg`,
        rig: id => `drawings/${id}/rig.json`,
        library: id => `drawings/${id}/library.json`,
        scene: id => `scenes/${id}.json`,
        sound: file => `sounds/${file}`,
    };

    // ----- Zip files -----
    const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
        for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
        return n >>> 0;
    });
    function crc32(bytes) {
        let crc = 0xffffffff;
        for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
        return (crc ^ 0xffffffff) >>> 0;
    }
    const le16 = v => [v & 255, (v >>> 8) & 255];
    const le32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

    /** A zip file (as a Blob) of `{ name, data }` entries, where `data` is bytes or text. Nothing is compressed. */
    function makeZip(entries, type = 'application/zip') {
        const parts = [];
        const central = [];
        let offset = 0;
        let centralSize = 0;
        for (const { name, data: content } of entries) {
            const data = typeof content === 'string' ? new TextEncoder().encode(content) : content;
            const nameBytes = new TextEncoder().encode(name);
            // Version 2.0, UTF-8 names, stored, no date (1980-01-01).
            const fields = [...le16(20), ...le16(0x0800), ...le16(0), ...le16(0), ...le16(0x21), ...le32(crc32(data)), ...le32(data.length), ...le32(data.length), ...le16(nameBytes.length), ...le16(0)];
            parts.push(new Uint8Array([...le32(0x04034b50), ...fields]), nameBytes, data);
            const head = new Uint8Array([...le32(0x02014b50), ...le16(20), ...fields, ...le16(0), ...le16(0), ...le16(0), ...le32(0), ...le32(offset)]);
            central.push(head, nameBytes);
            centralSize += head.length + nameBytes.length;
            offset += 30 + nameBytes.length + data.length;
        }
        const end = [...le32(0x06054b50), ...le16(0), ...le16(0), ...le16(entries.length), ...le16(entries.length), ...le32(centralSize), ...le32(offset), ...le16(0)];
        return new Blob([...parts, ...central, new Uint8Array(end)], { type });
    }

    /** Unpack a deflated entry, stopping as soon as it's larger than it said it was. */
    async function inflate(data, size) {
        const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        const out = new Uint8Array(size);
        let at = 0;
        for (let step = await reader.read(); !step.done; step = await reader.read()) {
            if (at + step.value.length > size) {
                await reader.cancel();
                throw new Error('it is damaged');
            }
            out.set(step.value, at);
            at += step.value.length;
        }
        if (at !== size) throw new Error('it is damaged');
        return out;
    }

    /** Read a zip's list of files. Nothing is unpacked until `read(name, limit)` asks for it. */
    async function openZip(blob) {
        if (blob.size > MAX_FILE) throw new Error(`it is larger than ${MAX_FILE / MB} MB`);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        let end = bytes.length - 22;
        while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
        if (end < 0) throw new Error('it is not a Blue Cherub project');
        const count = view.getUint16(end + 10, true);
        if (count > MAX_ENTRIES) throw new Error('it holds too many files');
        const entries = new Map();
        let unpacked = 0;
        try {
            let at = view.getUint32(end + 16, true);
            for (let i = 0; i < count; i++) {
                if (view.getUint32(at, true) !== 0x02014b50) throw new Error('bad entry');
                const nameLength = view.getUint16(at + 28, true);
                const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
                entries.set(name, {
                    method: view.getUint16(at + 10, true), crc: view.getUint32(at + 16, true),
                    packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), at: view.getUint32(at + 42, true),
                });
                at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
            }
        } catch {
            throw new Error('it is damaged');
        }
        return {
            has: name => entries.has(name),
            async read(name, limit = MAX_FILE) {
                const entry = entries.get(name);
                if (!entry) throw new Error(`it has no ${name}`);
                unpacked += entry.size;
                if (entry.size > limit || unpacked > MAX_UNPACKED) throw new Error(`${name} is too large`);
                if (entry.at + 30 > bytes.length) throw new Error('it is damaged');
                const start = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
                const data = bytes.subarray(start, start + entry.packed);
                if (entry.method !== 0 && entry.method !== 8) throw new Error(`${name} is packed in a way the studio can't read`);
                const out = entry.method === 8 ? await inflate(data, entry.size) : data;
                if (out.length !== entry.size || crc32(out) !== entry.crc) throw new Error('it is damaged');
                return out;
            },
        };
    }

    function downloadBlob(name, blob) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    // ----- The project format -----
    const isId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
    const slug = (text, fallback) => (text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 60).replace(/-+$/, '') || fallback;
    const titleOf = name => name.replace(/-/g, ' ').replace(/(^| )[a-z]/g, c => c.toUpperCase());
    const cleanName = (name, fallback) => (typeof name === 'string' ? name.trim().slice(0, MAX_NAME) : '') || fallback;
    const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

    function checkVersion(data, version, what) {
        if (Number.isInteger(data?.formatVersion) && data.formatVersion > version) throw new Error(`${what} was made with a newer version of the studio`);
        if (data?.formatVersion !== version) throw new Error(`${what} is not in a format the studio reads`);
    }

    /** A project.json's lists, with only what the format has in them. */
    function cleanProject(data) {
        checkVersion(data, PROJECT_VERSION, 'it');
        const list = (items, what, extra) => {
            const seen = new Set();
            return (Array.isArray(items) ? items : []).map(item => {
                if (!isId(item?.id) || seen.has(item.id)) throw new Error(`its list of ${what} is damaged`);
                seen.add(item.id);
                return { id: item.id, name: cleanName(item.name, item.id), ...extra?.(item) };
            });
        };
        return {
            formatVersion: PROJECT_VERSION,
            id: /^[0-9a-f-]{36}$/i.test(data.id) ? data.id.toLowerCase() : webui.uuid(),
            name: cleanName(data.name, UNTITLED),
            drawings: list(data.drawings, 'drawings', item => ({ kind: ['character', 'prop', 'background'].includes(item.kind) ? item.kind : 'character' })),
            scenes: list(data.scenes, 'scenes'),
            sounds: list(data.sounds, 'sounds', item => {
                if (typeof item.file !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}\.[a-z0-9]{1,5}$/.test(item.file)) throw new Error('its list of sounds is damaged');
                return { file: item.file };
            }),
        };
    }

    /**
     * Read a .cherub file: `{ project, files }`, where `files` maps each path to its text, or bytes for a sound.
     * Only files the project lists are read, and every drawing is cleaned as an imported one is.
     */
    async function readProjectFile(blob) {
        const zip = await openZip(blob);
        const text = async path => new TextDecoder().decode(await zip.read(path, MAX_TEXT));
        const json = async (path, version) => {
            let data;
            const source = await text(path);
            try {
                data = JSON.parse(source);
            } catch {
                throw new Error(`${path} is damaged`);
            }
            if (version) checkVersion(data, version, path);
            return data;
        };
        const project = cleanProject(await json('project.json'));
        const files = new Map();
        for (const { id } of project.drawings) {
            files.set(paths.svg(id), new XMLSerializer().serializeToString(core().sanitizeSvg(await text(paths.svg(id)))));
            const rig = await json(paths.rig(id), RIG_VERSION);
            if (!isObject(rig.parts)) throw new Error(`${paths.rig(id)} is damaged`);
            files.set(paths.rig(id), toJson(rig));
            if (zip.has(paths.library(id))) files.set(paths.library(id), toJson(await json(paths.library(id))));
        }
        const drawings = new Set(project.drawings.map(d => d.id));
        for (const { id } of project.scenes) {
            const scene = await json(paths.scene(id), SCENE_VERSION);
            const lists = [scene.cast, scene.tracks ?? [], scene.cameras ?? [], scene.sounds ?? []];
            if (!isObject(scene.stage) || !lists.every(items => Array.isArray(items) && items.every(isObject))) throw new Error(`${paths.scene(id)} is damaged`);
            const missing = scene.cast.find(member => !drawings.has(member.drawing));
            if (missing) throw new Error(`${paths.scene(id)} uses a drawing the project doesn't have`);
            files.set(paths.scene(id), toJson(scene));
        }
        for (const { file } of project.sounds) files.set(paths.sound(file), (await zip.read(paths.sound(file))).slice());
        return { project, files };
    }

    /** A project as a .cherub file. */
    function writeProjectFile({ project, files }) {
        return makeZip([{ name: 'project.json', data: toJson(project) }, ...[...files].map(([name, data]) => ({ name, data }))]);
    }

    /** Whether a scene is one drawing standing exactly in its own frame, as a scene made from a single rig does. */
    function fitsDrawing(scene, box) {
        const [member] = scene.cast;
        return scene.cast.length === 1 && (scene.cameras || []).length === 1 && !(scene.tracks || []).some(track => !track.part)
            && scene.stage.width === box[2] && scene.stage.height === box[3] && (member.x || 0) === -box[0] && (member.y || 0) === -box[1] && (member.scale ?? 1) === 1;
    }

    /** An id that isn't taken: the wanted one, or it with a number after it. */
    function freeId(wanted, taken) {
        if (!taken.includes(wanted)) return wanted;
        let n = 2;
        while (taken.includes(`${wanted}-${n}`)) n++;
        return `${wanted}-${n}`;
    }

    /** The frame a drawing is made in: `[x, y, width, height]`. Browsers use 300 by 150 for one that doesn't say. */
    function drawingBox(svgText) {
        const svg = new DOMParser().parseFromString(svgText, 'image/svg+xml').documentElement;
        const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
        return box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : [0, 0, 300, 150];
    }

    /** The camera a scene starts with: the whole stage, still. */
    const wholeStage = ({ width, height }) => ({ id: 'main', name: 'Main', aspect: [width, height], x: width / 2, y: height / 2, zoom: 1 });

    /** Stand a drawing on a scene's stage, in front and in the middle with its feet near the ground. Returns its cast id. */
    function placeMember(scene, drawingId, [x, y, width, height], kind = 'character') {
        const { stage } = scene;
        const id = freeId(drawingId, scene.cast.map(member => member.id));
        const behind = kind === 'background';
        const fit = [stage.width / width, stage.height / height];
        const scale = +(behind ? Math.max(...fit) : Math.min(...fit) * (kind === 'prop' ? 0.3 : 0.7)).toFixed(4);
        const bottom = behind ? (stage.height + height * scale) / 2 : stage.height * 0.95;
        const member = { id, drawing: drawingId, x: +((stage.width - width * scale) / 2 - x * scale).toFixed(2), y: +(bottom - (y + height) * scale).toFixed(2), scale };
        if (behind) scene.cast.unshift(member); else scene.cast.push(member);
        return id;
    }

    /** Make the stage another size, with everything on it scaled to fit and kept in the middle. Changes the scene given. */
    function resizeStage(scene, width, height) {
        const { stage } = scene;
        const factor = Math.min(width / stage.width, height / stage.height);
        const shift = { x: (width - stage.width * factor) / 2, y: (height - stage.height * factor) / 2 };
        const tidy = v => +v.toFixed(2);
        const move = (item, axis) => { item[axis] = tidy((item[axis] || 0) * factor + shift[axis]); };
        const keyed = track => !track.part && (track.property === 'x' || track.property === 'y');
        const cameras = scene.cameras || [];
        // How wide a camera of a shape sees at zoom 1.
        const fit = (size, [across, down]) => Math.min(size.width, size.height * across / down);
        for (const member of scene.cast) {
            move(member, 'x');
            move(member, 'y');
            member.scale = +((member.scale ?? 1) * factor).toFixed(4);
        }
        scene.tracks.filter(keyed).forEach(track => {
            track.keys.forEach(key => { key.value = tidy(key.value * factor + shift[track.property]); });
        });
        scene.tracks.filter(track => track.cast && !track.part && /^scale[XY]$/.test(track.property)).forEach(track => {
            track.keys.forEach(key => { key.value = +(key.value * factor).toFixed(4); });
        });
        for (const camera of cameras) {
            const tracks = scene.tracks.filter(track => track.camera === camera.id);
            if (!tracks.length && (camera.zoom ?? 1) === 1 && camera.x === stage.width / 2 && camera.y === stage.height / 2) {
                // Nobody has aimed it, so it keeps showing all it can. Alone, it also keeps the stage's shape.
                Object.assign(camera, { x: width / 2, y: height / 2 });
                if (cameras.length === 1 && camera.aspect[0] * stage.height === camera.aspect[1] * stage.width) camera.aspect = [width, height];
                continue;
            }
            // Aimed at something, so it keeps seeing the same part of the picture.
            const closer = fit({ width, height }, camera.aspect) / (fit(stage, camera.aspect) * factor);
            move(camera, 'x');
            move(camera, 'y');
            camera.zoom = +((camera.zoom ?? 1) * closer).toFixed(4);
            tracks.filter(track => track.property === 'zoom').forEach(track => {
                track.keys.forEach(key => { key.value = +(key.value * closer).toFixed(4); });
            });
        }
        scene.stage = { ...stage, width, height };
    }

    /** Rename parts in tracks: `names` maps old ids to new ones. A waiting key under a new name gives way to the renamed part's. */
    function renameParts(tracks, names) {
        const taken = new Set(names.values());
        return tracks.filter(track => names.has(track.part) || !taken.has(track.part))
            .map(track => names.has(track.part) ? { ...track, part: names.get(track.part) } : track);
    }

    /** The stage, cast, and camera that show one drawing exactly as it is framed. Avoids -0, which JSON can't hold. */
    function frameDrawing(castId, drawingId, [x, y, width, height]) {
        return {
            stage: { width, height, background: null },
            cast: [{ id: castId, drawing: drawingId, x: 0 - x, y: 0 - y, scale: 1 }],
            cameras: [wholeStage({ width, height })],
        };
    }

    /**
     * Put one cast member's animation, as a version 1 scene, into a version 2 scene, or into a new one that shows only that
     * drawing. Everyone else's tracks, the cameras, and the sounds are left alone. `box` is the drawing's own frame, and
     * `oldBox` is the frame it had before, so a scene that is just the drawing follows it when it changes size.
     */
    function mergeScene(scene, animation, { castId, drawingId, box, oldBox }) {
        const { fps, frameCount, holdFrames } = animation;
        const frame = frameDrawing(castId, drawingId, box);
        const base = scene || { formatVersion: SCENE_VERSION, ...frame, tracks: [], sounds: [] };
        const others = (base.tracks || []).filter(track => track.cast !== castId || !track.part);
        return {
            ...base,
            ...(scene && oldBox && fitsDrawing(scene, oldBox) ? { ...frame, stage: { ...frame.stage, background: scene.stage.background ?? null } } : {}),
            fps, frameCount, holdFrames,
            tracks: [...others, ...animation.tracks.map(track => ({ cast: castId, part: track.part, property: track.property, keys: track.keys }))],
        };
    }

    // ----- This browser's storage -----
    const done = request => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    let database = null;
    function openDatabase() {
        database ||= new Promise((resolve, reject) => {
            const request = indexedDB.open('bluecherub-studio', 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('projects', { keyPath: 'id' });
                // Files are kept apart, by project id and path, so a save writes only the ones that changed.
                request.result.createObjectStore('files');
            };
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => { db.close(); database = null; };
                db.onclose = () => { database = null; };
                resolve(db);
            };
            request.onerror = () => reject(request.error);
        }).catch(ex => {
            database = null;
            throw ex;
        });
        return database;
    }
    /** Run `work` in one transaction, and resolve to its result once everything is really stored. */
    async function transact(mode, work) {
        const tx = (await openDatabase()).transaction(['projects', 'files'], mode);
        const finished = new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error || new Error('the browser stopped it'));
        });
        // The work's own error says more than the abort it causes, so that one is reported.
        finished.catch(() => { });
        let result;
        try {
            result = await work(tx.objectStore('projects'), tx.objectStore('files'));
        } catch (ex) {
            try { tx.abort(); } catch { /* It has already stopped. */ }
            throw ex;
        }
        await finished;
        return result;
    }
    const filesOf = id => IDBKeyRange.bound([id], [id, []]);
    const storage = {
        /** Every project's record, the last changed first. */
        async list() {
            const records = await transact('readonly', projects => done(projects.getAll()));
            return records.sort((a, b) => b.changed - a.changed);
        },
        async load(id) {
            return transact('readonly', async (projects, files) => {
                const [record, keys, values] = await Promise.all([done(projects.get(id)), done(files.getAllKeys(filesOf(id))), done(files.getAll(filesOf(id)))]);
                return record ? { record, files: new Map(keys.map((key, i) => [key[1], values[i]])) } : null;
            });
        },
        /** Store a project's record and its changed files, unless another tab stored it since this one last did. */
        async save(record, all, changed, removed = []) {
            return transact('readwrite', async (projects, files) => {
                const stored = await done(projects.get(record.id));
                if (stored && stored.revision !== record.revision) throw new Error('it was changed in another tab. Download the project to keep this version');
                const next = { ...record, revision: record.revision + 1 };
                projects.put(next);
                for (const [path, data] of stored ? changed : all) files.put(data, [record.id, path]);
                removed.forEach(path => { files.delete([record.id, path]); });
                return next;
            });
        },
        async remove(id) {
            return transact('readwrite', async (projects, files) => {
                projects.delete(id);
                files.delete(filesOf(id));
            });
        },
    };

    /** Hold a project so no other tab can edit it. Resolves to a function that lets go, or null when another tab has it. */
    function holdProject(id) {
        // Only secure pages have locks. Without them, a save that would overwrite another tab's is still refused.
        if (!navigator.locks) return Promise.resolve(() => { });
        return new Promise(resolve => {
            navigator.locks.request(`bluecherub-project-${id}`, { ifAvailable: true }, lock => {
                if (!lock) {
                    resolve(null);
                    return undefined;
                }
                return new Promise(release => resolve(release));
            }).catch(() => resolve(() => { }));
        });
    }

    const sameContent = (a, b) => a === b || (a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((v, i) => v === b[i]));
    const when = time => new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

    /** An open project: what it holds, what is stored of it, and which drawing and scene the editors have. */
    function newSession(project, files, record) {
        return {
            // The open scene, and the cast member in it that the Rig and Animate tabs have. `staged` is how the Scene tab left it.
            project, files, sceneId: project.scenes[0]?.id || '', editing: null, undo: [], redo: [], staged: null,
            record: record || { id: project.id, revision: 0, changed: 0, downloaded: 0 },
            saved: record ? new Map(files) : new Map(), savedProject: record ? toJson(project) : '',
            pending: false, error: '', queue: Promise.resolve(),
            // Lets other tabs have the project. A new one is held from its first save.
            release: null,
        };
    }
    const emptyProject = () => ({ formatVersion: PROJECT_VERSION, id: webui.uuid(), name: UNTITLED, drawings: [], scenes: [], sounds: [] });

    window.appCherub = window.appCherub || {};
    Object.assign(window.appCherub, { makeZip, downloadBlob, readProjectFile, writeProjectFile, mergeScene, freeId, slug, titleOf, drawingBox, placeMember, resizeStage, wholeStage, scenePath: paths.scene, drawingPaths: paths, el });

    function el(tag, props = {}, children = []) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) {
            if (key === 'text') node.innerText = value;
            else if (key === 'click') node.addEventListener('click', value);
            else node.setAttribute(key, value);
        }
        node.append(...children);
        return node;
    }

    webui.define("app-cherub-project", {
        preload: 'alert app:cherub-player',
        props: {
            /** The open project's project.json. */
            project: {
                get() { return JSON.parse(JSON.stringify(this._session.project)); }
            },
            /** True when everything in the editors is stored in this browser. */
            isSaved: {
                get() { return !this._session.pending && !this._session.error; }
            },
            /** How many of the Scene tab's steps can be undone and redone. */
            stageSteps: {
                get() { return { undo: this._session.undo.length, redo: this._session.redo.length }; }
            },
            /** True while the project list shows in place of the editors. */
            listing: {
                get() { return !this._list.hidden; }
            },
        },
        constructor() {
            const t = this;
            const q = selector => t.template.querySelector(selector);
            t._bar = q('.bar');
            t._name = q('input[name="project-name"]');
            t._state = q('.state');
            t._backup = q('.backup');
            t._alert = q('webui-alert');
            t._list = q('.list');
            t._rows = q('.list ul');
            t._input = q('input[name="project-files"]');
            t._downloadButton = q('[data-action="download"]');
            t._session = newSession(emptyProject(), new Map());
            t._timer = 0;
            // Each drawing's frame, by its text, since reading one means parsing it.
            t._boxes = new Map();
            const actions = {
                projects: () => t.showList(),
                download: () => t.downloadProject(),
                new: () => t.newProject(),
                open: () => t._input.click(),
            };
            t.template.querySelectorAll('button[data-action]').forEach(button => { button.addEventListener('click', actions[button.dataset.action]); });
            t._name.addEventListener('change', () => t.rename(t._name.value));
            t._input.addEventListener('change', () => {
                const files = [...t._input.files];
                t._input.value = '';
                if (files.length) t.openFiles(files);
            });
            // Leaving is often the last a page hears before it's closed, so what is waiting is saved then.
            t._onHide = () => { if (document.visibilityState === 'hidden' && t._session.pending) t.save(); };
        },
        connected() {
            document.addEventListener('visibilitychange', this._onHide);
            this._render();
        },
        disconnected() {
            document.removeEventListener('visibilitychange', this._onHide);
        },
        reconnected() {
            document.addEventListener('visibilitychange', this._onHide);
        },
        /** Show the project list when this browser has projects. Otherwise the studio starts on an empty one. */
        async start() {
            const t = this;
            try {
                if ((await storage.list()).length && !t._session.pending) await t.showList();
            } catch (ex) {
                t._say(`This browser can't store projects (${ex?.message || ex}), so download the project to keep your work.`, 'warning');
            }
        },
        /** Let go of the open project so another studio on this page can carry on with it. Saves what is waiting. */
        keep() {
            const t = this;
            if (t._timer) t.save();
            return t._session;
        },
        /** Carry on with what keep returned. */
        restore(session) {
            this._session = session;
            this._render();
            this.changed();
        },
        /** Something in the editors changed, so save soon. */
        changed() {
            const t = this;
            t._session.pending = true;
            if (!t._timer) t._timer = setTimeout(() => t.save(), SAVE_DELAY);
            t._render();
        },
        /** Store what changed. Resolves to true when everything is stored. */
        save() {
            const t = this;
            clearTimeout(t._timer);
            t._timer = 0;
            const session = t._session;
            // One save at a time, even when the studio has been put back on the page by a new element.
            session.queue = session.queue.then(() => t._store(session));
            return session.queue;
        },
        async _store(session) {
            const t = this;
            // Closed since this was asked for, so the editors hold another project now.
            if (session !== t._session) return true;
            try {
                t._collect(session);
                const projectText = toJson(session.project);
                const changed = [...session.files].filter(([path, data]) => !sameContent(session.saved.get(path), data));
                if (session.project.drawings.length && (changed.length || projectText !== session.savedProject)) {
                    const files = new Map(session.files);
                    session.release ||= await holdProject(session.project.id);
                    if (!session.release) throw new Error('it is open in another tab');
                    session.record = await storage.save({ ...session.record, project: session.project, changed: Date.now() }, files, changed, [...session.saved.keys()].filter(path => !files.has(path)));
                    session.saved = files;
                    session.savedProject = projectText;
                }
                session.error = '';
            } catch (ex) {
                session.error = String(ex?.message || ex);
            }
            // Edits made while this was being stored have a save of their own coming.
            if (!t._timer) session.pending = !!session.error;
            t._render();
            if (!session.pending) t.dispatchEvent(new CustomEvent('saved'));
            return !session.error;
        },
        /** Take what the editors hold into the project. */
        _collect(session) {
            const t = this;
            const content = t.source?.();
            if (!content?.svg) return;
            const { project, files } = session;
            const box = content.viewBox || [0, 0, 300, 150];
            if (!session.editing) {
                const id = freeId(slug(content.name, 'drawing'), project.drawings.map(d => d.id));
                const title = titleOf(content.name);
                if (project.name === UNTITLED) project.name = cleanName(title, UNTITLED);
                project.drawings.push({ id, name: title, kind: 'character' });
                if (!project.scenes.length) {
                    project.scenes.push({ id: 'scene-1', name: 'Scene 1' });
                    session.sceneId = 'scene-1';
                }
                const path = paths.scene(session.sceneId);
                let castId = id;
                if (files.has(path)) {
                    // Drawn for a scene that has nobody in it yet, so it joins the ones the scene may have by now.
                    const scene = JSON.parse(files.get(path));
                    castId = placeMember(scene, id, box);
                    files.set(path, toJson(scene));
                }
                session.editing = { drawingId: id, castId, box, name: content.name, keys: content.partKeys };
            }
            const { sceneId } = session;
            const { drawingId, castId } = session.editing;
            t._followRenames(session, content.partKeys);
            if (content.name !== session.editing.name) {
                // Another drawing took this one's place, so the project's list says what it is now.
                project.drawings.find(d => d.id === drawingId).name = titleOf(content.name);
                session.editing.name = content.name;
            }
            const stored = files.get(paths.scene(sceneId));
            const { library, ...animation } = content.scene;
            files.set(paths.svg(drawingId), content.svg);
            files.set(paths.rig(drawingId), toJson({ ...content.rig, svg: 'drawing.svg' }));
            files.set(paths.library(drawingId), toJson(library));
            files.set(paths.scene(sceneId), toJson(mergeScene(stored ? JSON.parse(stored) : null, animation, { castId, drawingId, box, oldBox: session.editing.box })));
            session.editing.box = box;
        },
        /** Rename a part in everything else that moves the same drawing: other copies of it, and every other scene. */
        _followRenames(session, partKeys = {}) {
            const { files, editing, project, sceneId } = session;
            const current = new Map(Object.entries(partKeys).map(([part, key]) => [key, part]));
            const names = new Map(Object.entries(editing.keys || {})
                .map(([part, key]) => [part, current.get(key)]).filter(([part, name]) => name && name !== part));
            editing.keys = partKeys;
            if (!names.size) return;
            for (const { id } of project.scenes) {
                const scene = JSON.parse(files.get(paths.scene(id)));
                const members = scene.cast.filter(m => m.drawing === editing.drawingId && !(id === sceneId && m.id === editing.castId)).map(m => m.id);
                if (!members.length) continue;
                const moved = members.flatMap(member => renameParts(scene.tracks.filter(track => track.cast === member && track.part), names));
                scene.tracks = [...scene.tracks.filter(track => !members.includes(track.cast) || !track.part), ...moved];
                files.set(paths.scene(id), toJson(scene));
            }
        },
        // ----- Scenes and their casts -----
        /**
         * The open scene for the Scene tab, with what the other tabs changed: `{ project, scene, sceneId, castId, drawings }`.
         * `drawings` has each drawing's `svg`, `rig`, and `box`, and `sounds` each sound's bytes. The scene is a copy, for changing and giving to putScene.
         */
        readStage() {
            const t = this;
            const session = t._session;
            const { project, files } = session;
            t._collect(session);
            const text = files.get(paths.scene(session.sceneId));
            // Undo goes back over the Scene tab's own steps, so it stops at anything the other tabs changed since.
            if (session.staged && !t._sameWork(session.staged, session)) Object.assign(session, { undo: [], redo: [], staged: null });
            const drawings = Object.fromEntries(project.drawings.map(({ id }) => {
                const svg = files.get(paths.svg(id));
                let box = t._boxes.get(svg);
                if (!box) t._boxes.set(svg, box = drawingBox(svg));
                return [id, { svg, rig: JSON.parse(files.get(paths.rig(id))), box }];
            }));
            const sounds = Object.fromEntries(project.sounds.map(({ id, file }) => [id, files.get(paths.sound(file))]));
            return { project: t.project, scene: text ? JSON.parse(text) : null, sceneId: session.sceneId, castId: session.editing?.castId || null, drawings, sounds };
        },
        /** The drawings a scene uses, by id. */
        castOf(sceneId) {
            return JSON.parse(this._session.files.get(paths.scene(sceneId))).cast.map(member => member.drawing);
        },
        /** The sounds a scene plays, by id. */
        soundsOf(sceneId) {
            return (JSON.parse(this._session.files.get(paths.scene(sceneId))).sounds || []).map(clip => clip?.sound);
        },
        _sameWork(a, b) {
            const lists = ({ project }) => toJson([project.drawings, project.scenes]);
            return a.files.size === b.files.size && lists(a) === lists(b) && [...a.files].every(([path, data]) => sameContent(data, b.files.get(path)));
        },
        _snapshot(session) {
            return { project: JSON.parse(JSON.stringify(session.project)), files: new Map(session.files), sceneId: session.sceneId, castId: session.editing?.castId };
        },
        /**
         * Make one change on the Scene tab that Undo can take back. `change(project, files)` edits them in place, and can
         * return the `sceneId` and `castId` to have open after it.
         */
        async editProject(change) {
            const t = this;
            const session = t._session;
            t._collect(session);
            const before = t._snapshot(session);
            const open = change(session.project, session.files) || {};
            session.undo = [...session.undo.slice(1 - UNDO_STEPS), before];
            session.redo = [];
            await t._settle(session, before, open);
        },
        /** Store the open scene as the Scene tab changed it. */
        putScene(scene) {
            return this.editProject((_project, files) => { files.set(paths.scene(this._session.sceneId), toJson(scene)); });
        },
        /** Take back the Scene tab's last change, or with `redo` make it again. */
        async undoStage(redo = false) {
            const t = this;
            const session = t._session;
            const [from, to] = redo ? [session.redo, session.undo] : [session.undo, session.redo];
            const wanted = from.pop();
            if (!wanted) return;
            t._collect(session);
            const before = t._snapshot(session);
            to.push(before);
            // The project's name isn't part of a step.
            session.project = { ...wanted.project, name: session.project.name };
            session.files = new Map(wanted.files);
            await t._settle(session, before, wanted);
        },
        /** After a change to scenes: keep the editors on something that is still there, and give them what changed. */
        async _settle(session, before, { sceneId = session.sceneId, castId = session.editing?.castId }) {
            const t = this;
            const { project, files } = session;
            const known = project.scenes.some(scene => scene.id === sceneId);
            session.sceneId = known ? sceneId : project.scenes[0]?.id || '';
            const content = (from, scene, cast) => {
                const text = from.files.get(paths.scene(scene));
                const data = text ? JSON.parse(text) : null;
                const member = data?.cast.find(m => m.id === cast);
                return member ? toJson([scene, cast, member.drawing, core().memberScene(data, cast), from.files.get(paths.svg(member.drawing)), from.files.get(paths.rig(member.drawing)), from.files.get(paths.library(member.drawing))]) : '';
            };
            const wanted = content(session, session.sceneId, castId);
            const shown = content(before, before.sceneId, before.castId);
            if (!wanted || wanted !== shown) await t._editMember(castId);
            // Undo can bring back a scene as it was before the editors tidied it, so the mark is what they give back.
            if (session !== t._session) return;
            t._collect(session);
            session.staged = { project: JSON.parse(JSON.stringify(project)), files: new Map(files) };
            t.changed();
        },
        /** Open another scene, on its first character. */
        async openScene(sceneId) {
            const t = this;
            const session = t._session;
            if (sceneId === session.sceneId) return;
            t._collect(session);
            session.sceneId = sceneId;
            await t._editMember();
            t.changed();
        },
        /** Give the Rig and Animate tabs another member of the open scene. */
        async openMember(castId) {
            const t = this;
            if (!castId || castId === t._session.editing?.castId) return;
            t._collect(t._session);
            await t._editMember(castId);
            t.changed();
        },
        /** What the editors get for a cast member, and what the session keeps about it. */
        _member(session, castId) {
            const { project, files } = session;
            const text = files.get(paths.scene(session.sceneId));
            const scene = text ? JSON.parse(text) : null;
            const kind = member => project.drawings.find(d => d.id === member.drawing)?.kind;
            const member = scene?.cast.find(m => m.id === castId) || scene?.cast.findLast(m => kind(m) === 'character') || scene?.cast.at(-1);
            if (!member) {
                session.editing = null;
                return { scene: scene ? core().memberScene(scene, '') : null };
            }
            const id = member.drawing;
            const library = files.get(paths.library(id));
            session.editing = { drawingId: id, castId: member.id, box: null, name: id, keys: null };
            return {
                svg: files.get(paths.svg(id)), rig: JSON.parse(files.get(paths.rig(id))), name: id,
                scene: { ...core().memberScene(scene, member.id), library: library ? JSON.parse(library) : {} },
            };
        },
        async _editMember(castId) {
            const t = this;
            const session = t._session;
            // The editors take it before the first wait, so a save in between never mixes two members.
            const shown = t.show?.(t._member(session, castId), { stay: true });
            t._noteEditors(session);
            await shown;
        },
        /** Remember how the editors have the member they were just given. */
        _noteEditors(session) {
            const content = this.source?.();
            if (session.editing && content) Object.assign(session.editing, { box: content.viewBox || session.editing.box, keys: content.partKeys });
        },
        /** Save, and stop working on the open project. Resolves to false when it can't be saved and the person wants to stay. */
        async _leave() {
            const t = this;
            const session = t._session;
            if (session.pending && !await t.save()) {
                try {
                    await webui.dialog({
                        title: 'This project is not saved', content: 'This browser could not store the latest changes. Leaving the project loses them. Cancel, then download the project to keep it.',
                        confirm: 'Leave without saving', cancel: 'Cancel',
                    });
                } catch {
                    return false;
                }
            }
            return true;
        },
        /** Make a project the open one and put it in the editors. */
        async _use(session, content) {
            const t = this;
            const previous = t._session;
            clearTimeout(t._timer);
            t._timer = 0;
            t._session = session;
            try {
                // The editors take it before the first wait, so a part renamed while it opens is renamed in every scene.
                const shown = t.show?.(content);
                t._noteEditors(session);
                await shown;
            } catch (ex) {
                // The editors refused it, so go back to what was open, as it was last stored.
                session.release?.();
                t._session = newSession(emptyProject(), new Map());
                previous.release?.();
                await t.show?.(null);
                await t.showList();
                throw ex;
            }
            previous.release?.();
            t._showEditors();
        },
        async newProject() {
            const t = this;
            if (!await t._leave()) return;
            const session = newSession(emptyProject(), new Map());
            t._say('');
            await t._use(session, null);
        },
        /** Open a project stored in this browser. */
        async openStored(id) {
            const t = this;
            if (id === t._session.project.id) {
                t._say('');
                t._showEditors();
                return;
            }
            if (!await t._leave()) return;
            const release = await holdProject(id);
            if (!release) {
                t._say('That project is open in another tab. Close it there to open it here.', 'warning');
                return;
            }
            try {
                const stored = await storage.load(id);
                if (!stored) throw new Error('it is no longer in this browser');
                const session = newSession(cleanProject(stored.record.project), stored.files, stored.record);
                session.release = release;
                t._say('');
                await t._useProject(session);
            } catch (ex) {
                release();
                t._say(`Could not open the project: ${ex?.message || ex}`, 'danger');
                if (t.listing) await t._renderList();
            }
        },
        /** Put a project's first scene, and the front character in it, in the editors. */
        async _useProject(session) {
            if (!session.project.scenes.length) throw new Error('it has no scenes');
            await this._use(session, this._member(session));
        },
        /** Open a .cherub project file, or make a project from an .svg with the .rig.json and .scene.json that go with it. */
        async openFiles(files) {
            const t = this;
            const names = files.map(file => file.name).join(', ');
            try {
                const packed = files.find(file => /\.cherub$/i.test(file.name));
                if (packed) await t._openPacked(packed);
                else await t._openLoose(files);
            } catch (ex) {
                t._say(`Could not open ${names}: ${ex?.message || ex}`, 'danger');
            }
        },
        async _openPacked(file) {
            const t = this;
            const { project, files } = await readProjectFile(file);
            if (!await t._leave()) return;
            const stored = await storage.load(project.id).catch(() => null);
            if (stored || project.id === t._session.project.id) {
                const same = stored && toJson(stored.record.project) === toJson(project)
                    && stored.files.size === files.size && [...files].every(([path, data]) => sameContent(stored.files.get(path), data));
                if (same) {
                    await t.openStored(project.id);
                    return;
                }
                // Never write over the copy in this browser, which may be the newer one.
                project.id = webui.uuid();
                project.name = `${project.name.slice(0, MAX_NAME - 12)} (from file)`;
            }
            const session = newSession(project, files);
            t._say(stored ? `This browser already has a different version of this project, so the file opened as “${project.name}”.` : '', 'info');
            await t._useProject(session);
            t.changed();
        },
        async _openLoose(files) {
            const t = this;
            const read = file => {
                if (file.size > MAX_TEXT) throw new Error(`${file.name} is larger than ${MAX_TEXT / MB} MB`);
                return file.text();
            };
            const svgFile = files.find(file => /\.svg$/i.test(file.name));
            if (!svgFile) throw new Error('choose a .cherub project, or an .svg with its .rig.json and .scene.json');
            const data = await Promise.all(files.filter(file => /\.json$/i.test(file.name)).map(async file => {
                try {
                    return JSON.parse(await read(file));
                } catch (ex) {
                    throw ex instanceof SyntaxError ? new Error(`${file.name} is damaged`) : ex;
                }
            }));
            const rig = data.find(item => isObject(item?.parts)) || null;
            const scene = data.find(item => Array.isArray(item?.tracks)) || null;
            if (rig) checkVersion(rig, RIG_VERSION, 'the rig');
            if (scene) checkVersion(scene, 1, 'the scene');
            if (scene && !rig) throw new Error('the scene needs its .rig.json too');
            const svg = await read(svgFile);
            core().sanitizeSvg(svg);
            if (!await t._leave()) return;
            const session = newSession(emptyProject(), new Map());
            t._say('');
            await t._use(session, { svg, rig, scene, name: slug(svgFile.name.replace(/\.svg$/i, ''), 'drawing') });
            t.changed();
        },
        async downloadProject() {
            const t = this;
            const session = t._session;
            t._collect(session);
            if (!session.project.drawings.length) return;
            const name = `${slug(session.project.name, 'project')}.cherub`;
            downloadBlob(name, writeProjectFile(session));
            session.record.downloaded = Date.now();
            session.savedProject = '';
            t.changed();
            await t.save();
            t._say(`Downloaded ${name}.`, 'success');
            t.dispatchEvent(new CustomEvent('downloaded', { detail: { name } }));
        },
        rename(name) {
            const t = this;
            t._session.project.name = cleanName(name, t._session.project.name);
            t.changed();
        },
        async deleteStored(record) {
            const t = this;
            try {
                await webui.dialog({
                    title: 'Delete project', content: el('p', { text: `Delete “${record.project.name}” from this browser? This can't be undone. ${record.downloaded ? `Its project file was last downloaded ${when(record.downloaded)}.` : 'Its project file was never downloaded.'}` }),
                    confirm: 'Delete', cancel: 'Cancel',
                });
            } catch {
                return;
            }
            const current = record.id === t._session.project.id;
            const release = (current && t._session.release) || await holdProject(record.id);
            if (!release) {
                t._say('That project is open in another tab. Close it there to delete it.', 'warning');
                return;
            }
            try {
                if (current) {
                    clearTimeout(t._timer);
                    t._timer = 0;
                    // A save already under way has to finish first, or it would put the project back.
                    await t._session.queue;
                    t._session = newSession(emptyProject(), new Map());
                    await t.show?.(null);
                }
                await storage.remove(record.id);
                t._say(`Deleted “${record.project.name}”.`, 'success');
            } catch (ex) {
                t._say(`Could not delete the project: ${ex?.message || ex}`, 'danger');
            } finally {
                release();
            }
            if (!(await storage.list().catch(() => [])).length) t._showEditors();
            else await t.showList();
        },
        // ----- Display -----
        async showList() {
            const t = this;
            if (t._session.pending) await t.save();
            await t._renderList();
            t._list.hidden = false;
            t._render();
            t.dispatchEvent(new CustomEvent('listing'));
        },
        _showEditors() {
            const t = this;
            t._list.hidden = true;
            t._render();
            t.dispatchEvent(new CustomEvent('listing'));
        },
        async _renderList() {
            const t = this;
            let records = [];
            try {
                records = await storage.list();
            } catch (ex) {
                t._say(`Could not read this browser's projects: ${ex?.message || ex}`, 'danger');
            }
            t._rows.replaceChildren(...records.map((record, index) => {
                const { name } = record.project;
                const open = index === 0 ? 'Continue' : 'Open';
                return el('li', {}, [
                    el('div', { class: 'about' }, [
                        el('strong', { text: name }),
                        el('span', { class: 'note', text: `Changed ${when(record.changed)}. ${record.downloaded ? `Project file downloaded ${when(record.downloaded)}.` : 'Project file never downloaded.'}` }),
                    ]),
                    el('div', { class: 'row' }, [
                        el('button', { type: 'button', 'aria-label': `Delete ${name}`, text: 'Delete', click: () => t.deleteStored(record) }),
                        el('button', { type: 'button', ...(index === 0 ? { class: 'primary' } : {}), 'aria-label': `${open} ${name}`, text: open, click: () => t.openStored(record.id) }),
                    ]),
                ]);
            }));
            if (!records.length) t._rows.append(el('li', { class: 'note', text: 'No projects in this browser yet.' }));
        },
        _say(message, theme = 'info') {
            this._message = { message, theme };
            if (typeof this._alert.setValue === 'function') this._alert.setValue(message, theme);
            this._alert.hidden = !message;
        },
        _render() {
            const t = this;
            const { project, pending, error, record } = t._session;
            const has = project.drawings.length > 0;
            t._bar.hidden = t.listing;
            if (t.shadowRoot?.activeElement !== t._name) t._name.value = project.name;
            t._downloadButton.disabled = !has && !pending;
            t._state.classList.toggle('problem', !!error);
            const state = error ? `Not saved: ${error}.` : pending ? 'Saving…' : has ? 'Saved in this browser' : 'Nothing to save yet';
            if (t._state.innerText !== state) t._state.innerText = state;
            const downloaded = !has ? 'This project is empty.' : !record.downloaded ? 'This project file has never been downloaded.'
                : `Project file last downloaded ${when(record.downloaded)}${record.changed > record.downloaded + 1000 ? ', before the latest changes' : ''}.`;
            // There from the start, so the first save doesn't push the drawing down while someone works on it.
            t._backup.hidden = t.listing;
            t._backup.innerText = `Browser storage isn't a backup: clearing the browser's data removes it. ${downloaded}`;
        },
        shadowTemplate: `
<div class="bar">
<button type="button" data-action="projects">Projects</button>
<label>Project name <input type="text" name="project-name" maxlength="${MAX_NAME}" autocomplete="off"></label>
<span class="state" role="status"></span>
<span class="gap"></span>
<button type="button" data-action="download" class="primary" disabled>Download project</button>
</div>
<p class="note backup" hidden></p>
<webui-alert hidden></webui-alert>
<section class="list" aria-labelledby="list-title" hidden>
<h2 id="list-title">Your projects</h2>
<ul></ul>
<p class="note">Projects are kept in this browser, and anyone who uses it can open them. Browser storage isn't a backup: clearing the browser's data removes them, so download the ones you want to keep.</p>
<div class="row">
<button type="button" data-action="open">Open project file</button>
<button type="button" data-action="new">New project</button>
</div>
<p class="note">Open project file also takes an .svg with its .rig.json and .scene.json. Choose them together.</p>
</section>
<input type="file" name="project-files" accept=".cherub,.svg,.json" multiple hidden>
<style type="text/css">
:host {
display:block;
margin-bottom:0.75rem;
--rig-border:color-mix(in srgb, currentColor 25%, transparent);
}
[hidden] {
display:none !important;
}
h2 {
font-size:1.2rem;
margin:0 0 0.5rem;
}
button, input {
font:inherit;
}
button {
padding:0.35rem 0.75rem;
border:1px solid var(--rig-border);
border-radius:0.35rem;
background:transparent;
color:inherit;
cursor:pointer;
}
button:disabled {
opacity:0.5;
cursor:default;
}
button.primary {
border-color:transparent;
background:var(--color-primary, #0980a4);
color:var(--color-primary-offset, #fff);
}
button:focus-visible, input:focus-visible {
outline:3px solid var(--color-active, #0b78ce);
outline-offset:2px;
}
.bar, .row {
display:flex;
flex-wrap:wrap;
align-items:center;
gap:0.5rem;
}
.bar label {
display:flex;
flex-wrap:wrap;
align-items:center;
gap:0.35rem;
min-width:0;
}
.bar input {
width:16rem;
max-width:100%;
box-sizing:border-box;
padding:0.3rem 0.5rem;
border:1px solid var(--rig-border);
border-radius:0.35rem;
background:transparent;
color:inherit;
}
.gap {
flex:1;
}
.problem {
font-weight:bold;
}
.note {
margin:0.35rem 0;
font-size:0.9rem;
}
.row {
justify-content:flex-end;
margin-left:auto;
}
ul {
list-style:none;
margin:0;
padding:0;
}
li {
display:flex;
flex-wrap:wrap;
align-items:center;
gap:0.5rem;
padding:0.6rem 0;
border-bottom:1px solid var(--rig-border);
}
.about {
flex:1 1 14rem;
min-width:0;
overflow-wrap:anywhere;
}
.about span {
display:block;
}
</style>
`
    });
}
