"use strict";/*!
 * Blue Cherub stage: the Scene tab, where drawings are put on a stage, placed, layered, and moved, scene by scene.
 */
{
    const core = () => window.appCherub;
    const copy = value => JSON.parse(JSON.stringify(value));
    const round = (v, digits = 2) => +v.toFixed(digits) || 0;
    // What a whole member can key, and where each one rests.
    const RESTS = { rotate: 0, opacity: 1, layer: 0 };
    const KEYED = ['x', 'y', 'rotate', 'scaleX', 'scaleY', 'opacity'];
    const SIZES = [[1920, 1080, 'Wide'], [1080, 1920, 'Tall'], [1080, 1080, 'Square']];
    const KINDS = { character: 'Character', prop: 'Prop', background: 'Background' };
    const EASES = [['inOut', 'Smooth (ease in and out)'], ['linear', 'Steady (linear)'], ['in', 'Speed up (ease in)'], ['out', 'Slow down (ease out)'], ['step', 'Hold, then jump']];

    // ----- A member's own keys -----
    const ownTracks = (scene, id) => scene.tracks.filter(track => track.cast === id && !track.part);
    const trackOf = (scene, id, property) => ownTracks(scene, id).find(track => track.property === property);
    /** Whether a member moves during the scene. If not, changing it changes it for the whole scene. */
    const moves = (scene, id) => ownTracks(scene, id).some(track => track.property === 'x' || track.keys.length > 1);

    /** What a property is wherever it has no keys. */
    const restOf = (member, property) => property in RESTS ? RESTS[property] : member[property.startsWith('scale') ? 'scale' : property];

    /** Set a member's value: a key at the frame when it moves, and otherwise its place for the whole scene. */
    function put(scene, id, property, value, frame) {
        const member = scene.cast.find(m => m.id === id);
        let track = trackOf(scene, id, property);
        const placed = property === 'x' || property === 'y';
        const moving = moves(scene, id);
        if (!moving && placed && !track) {
            member[property] = value;
            return;
        }
        if (!moving) {
            scene.tracks = scene.tracks.filter(item => item !== track);
            if (value !== restOf(member, property)) scene.tracks.push({ cast: id, property, keys: [{ frame: 0, value, ease: 'inOut' }] });
            return;
        }
        if (!track) {
            track = { cast: id, property, keys: [] };
            scene.tracks.push(track);
            // The first key would set the frames before it too, so they get one with what they had.
            if (frame > 0) track.keys.push({ frame: 0, value: restOf(member, property), ease: property === 'layer' ? 'step' : 'inOut' });
        }
        const key = track.keys.find(k => k.frame === frame);
        if (key) key.value = value;
        else track.keys.push({ frame, value, ease: property === 'layer' ? 'step' : 'inOut' });
        track.keys.sort((a, b) => a.frame - b.frame);
    }

    /** Where the stage's table has a member at a frame. */
    function placeAt(table, id, frame) {
        const at = (Math.min(frame, table.frameCount - 1) * table.cast.length + table.cast.indexOf(id)) * table.valuesPerCast;
        const [a, b, c, d, e, f, opacity, layer] = table.values.slice(at, at + table.valuesPerCast);
        return { a, b, c, d, x: e, y: f, opacity, layer };
    }

    /** A member's pose at a frame, with its feet: the middle of the bottom of its drawing, which it turns and grows around. */
    function poseOf(scene, table, id, frame, [bx, by, width, height]) {
        const place = placeAt(table, id, frame);
        const { a, b, c, d, x, y } = place;
        const anchor = [bx + width / 2, by + height];
        let rotate = Math.atan2(-c, d) * 180 / Math.PI;
        // A matrix can't tell a full turn from none, so stay with the keys' own count of turns.
        const keys = trackOf(scene, id, 'rotate')?.keys || [];
        const near = keys.filter(key => key.frame <= frame).at(-1) || keys[0];
        if (near) rotate += 360 * Math.round((near.value - rotate) / 360);
        return {
            anchor, x, y, rotate, opacity: place.opacity, layer: place.layer,
            scaleX: Math.hypot(a, b) * (a * d - b * c < 0 ? -1 : 1), scaleY: Math.hypot(c, d),
            feetX: x + a * anchor[0] + c * anchor[1], feetY: y + b * anchor[0] + d * anchor[1],
        };
    }

    /** Change some of a member's pose, keeping its feet where they are unless they are what changes. */
    function setPose(scene, id, frame, from, changes) {
        const member = scene.cast.find(m => m.id === id);
        const to = { ...from, ...changes };
        if (changes.size !== undefined) {
            to.scaleY = changes.size;
            to.scaleX = changes.size * Math.sign(from.scaleX || 1);
        }
        for (const property of ['opacity', 'layer']) if (changes[property] !== undefined) put(scene, id, property, changes[property], frame);
        if (changes.rotate !== undefined) put(scene, id, 'rotate', round(to.rotate), frame);
        if (to.scaleX !== from.scaleX || to.scaleY !== from.scaleY) {
            if (moves(scene, id)) {
                put(scene, id, 'scaleX', round(to.scaleX, 4), frame);
                put(scene, id, 'scaleY', round(to.scaleY, 4), frame);
            } else {
                // Its size for the whole scene. Only facing the other way needs a key.
                member.scale = round(to.scaleY, 4);
                put(scene, id, 'scaleY', member.scale, frame);
                put(scene, id, 'scaleX', round(to.scaleX, 4), frame);
            }
        }
        if (['feetX', 'feetY', 'rotate', 'size', 'scaleX'].some(name => changes[name] !== undefined)) {
            const angle = to.rotate * Math.PI / 180;
            const [ax, ay] = [to.anchor[0] * to.scaleX, to.anchor[1] * to.scaleY];
            put(scene, id, 'x', round(to.feetX - (ax * Math.cos(angle) - ay * Math.sin(angle))), frame);
            put(scene, id, 'y', round(to.feetY - (ax * Math.sin(angle) + ay * Math.cos(angle))), frame);
        }
    }

    /** Key a member's whole pose at a frame. */
    function keyPose(scene, id, frame, pose) {
        const values = { x: round(pose.x), y: round(pose.y), rotate: round(pose.rotate), scaleX: round(pose.scaleX, 4), scaleY: round(pose.scaleY, 4), opacity: round(pose.opacity, 3) };
        // From its first x key on, a member moves, so every change after it is a key.
        if (!trackOf(scene, id, 'x')) scene.tracks.push({ cast: id, property: 'x', keys: [{ frame, value: values.x, ease: 'inOut' }] });
        KEYED.forEach(property => { put(scene, id, property, values[property], frame); });
    }

    /** Stop a member moving, standing as it does in the pose. */
    function holdPose(scene, id, pose) {
        const member = scene.cast.find(m => m.id === id);
        scene.tracks = scene.tracks.filter(track => track.cast !== id || track.part);
        Object.assign(member, { x: round(pose.x), y: round(pose.y), scale: round(pose.scaleY, 4) });
        const rest = { rotate: round(pose.rotate), scaleX: round(pose.scaleX, 4), opacity: round(pose.opacity, 3), layer: pose.layer };
        for (const [property, value] of Object.entries(rest)) put(scene, id, property, value, 0);
    }

    /** Turn a member to face the other way: for the whole scene, or from this frame on when it moves. */
    function flip(scene, table, id, frame, box) {
        const pose = poseOf(scene, table, id, frame, box);
        if (!moves(scene, id)) {
            setPose(scene, id, frame, pose, { scaleX: -pose.scaleX });
            return;
        }
        const properties = ['scaleX', 'x', 'y'];
        const valuesAt = f => {
            const p = poseOf(scene, table, id, f, box);
            return { scaleX: round(p.scaleX, 4), x: round(p.x), y: round(p.y) };
        };
        // It turns between two frames. Without the key just before, it would squash flat on the way.
        const before = frame > 0 ? valuesAt(frame - 1) : null;
        const now = valuesAt(frame);
        for (const property of properties) {
            if (before) put(scene, id, property, before[property], frame - 1);
            put(scene, id, property, now[property], frame);
            for (const key of trackOf(scene, id, property).keys) {
                if (key.frame === frame - 1) key.ease = 'step';
                if (key.frame < frame) continue;
                const { a, b } = placeAt(table, id, key.frame);
                if (property === 'scaleX') key.value = -key.value;
                if (property === 'x') key.value = round(key.value + 2 * a * pose.anchor[0]);
                if (property === 'y') key.value = round(key.value + 2 * b * pose.anchor[0]);
            }
        }
    }

    // ----- Cameras -----
    const SHAPES = [['wide', 'Wide', [16, 9]], ['tall', 'Tall', [9, 16]], ['square', 'Square', [1, 1]]];
    const cameraTracks = (scene, id) => scene.tracks.filter(track => track.camera === id);

    /** What a camera sees at a frame: its middle, zoom, and the part of the stage in its picture. */
    function viewOf(scene, table, id, frame) {
        const at = (Math.min(frame, table.frameCount - 1) * table.cameras.length + table.cameras.indexOf(id)) * 4;
        const [left, top, width, height] = table.cameraValues.slice(at, at + 4);
        const { stage, cameras } = scene;
        const [across, down] = cameras.find(camera => camera.id === id).aspect;
        return { left, top, width, height, x: left + width / 2, y: top + height / 2, zoom: Math.min(stage.width, stage.height * across / down) / width };
    }

    /** Aim a camera: for the whole scene, or with keys at the frame once it moves. `all` keys everything, which starts it moving. */
    function aim(scene, id, frame, values, all) {
        const camera = scene.cameras.find(c => c.id === id);
        const moving = all || cameraTracks(scene, id).length > 0;
        for (const [property, raw] of Object.entries(values)) {
            const value = round(raw, property === 'zoom' ? 4 : 2);
            if (!moving) {
                camera[property] = value;
                continue;
            }
            let track = cameraTracks(scene, id).find(item => item.property === property);
            if (!track) {
                track = { camera: id, property, keys: [] };
                if (frame > 0 && !all) track.keys.push({ frame: 0, value: camera[property], ease: 'inOut' });
                scene.tracks.push(track);
            }
            const key = track.keys.find(k => k.frame === frame);
            if (key) key.value = value;
            else track.keys.push({ frame, value, ease: 'inOut' });
            track.keys.sort((a, b) => a.frame - b.frame);
        }
    }

    /** Stop a camera moving, seeing what it sees in the view. */
    function holdCamera(scene, id, { x, y, zoom }) {
        scene.tracks = scene.tracks.filter(track => track.camera !== id);
        aim(scene, id, 0, { x, y, zoom });
    }

    webui.define("app-cherub-stage", {
        preload: 'alert app:cherub-sound app:cherub-player app:cherub-project app:cherub-export',
        props: {
            /** The cast id of the selected member, or null. */
            selected: {
                get() { return this._selected; }
            },
            /** The open scene's members, front first: `{ id, name }`. */
            members: {
                get() {
                    const t = this;
                    t._sync();
                    return t._members();
                }
            },
            /** The id of the selected camera, or null. While one is selected, dragging on the stage aims it. */
            selectedCamera: {
                get() { return this._camera; }
            },
            /** The app-cherub-sound that plays this scene's sounds. */
            sound: {
                get() { return this._sound; }
            },
            /** The scene on the stage. */
            sceneData: {
                get() { return copy(this._scene); }
            },
        },
        constructor() {
            const t = this;
            const q = selector => t.template.querySelector(selector);
            t._player = q('app-cherub-player');
            t._wrap = q('.stage-wrap');
            t._overlay = q('.overlay');
            t._empty = q('.empty');
            t._alert = q('webui-alert');
            t._scenes = q('.scenes');
            t._drawingList = q('.drawings');
            t._cast = q('.cast');
            t._panel = q('.selected');
            t._lanes = q('.lanes');
            t._slider = q('input[name="frame"]');
            t._frameText = q('.frame-text');
            t._importKind = q('select[name="import-kind"]');
            t._input = q('input[name="drawing-files"]');
            t._size = q('select[name="stage-size"]');
            t._back = q('input[name="stage-color"]');
            t._clear = q('input[name="stage-clear"]');
            t._fields = Object.fromEntries([...t.template.querySelectorAll('[data-field]')].map(input => [input.dataset.field, input]));
            t._ease = q('select[name="ease"]');
            t._timing = { fps: q('input[name="fps"]'), frameCount: q('input[name="length"]'), twos: q('input[name="twos"]') };
            t._cameraList = q('.cameras');
            t._cameraPanel = q('.camera');
            t._cameraFields = Object.fromEntries([...t.template.querySelectorAll('[data-camera-field]')].map(input => [input.dataset.cameraField, input]));
            t._cameraEase = q('select[name="camera-ease"]');
            t._shape = q('select[name="camera-shape"]');
            t._view = q('select[name="view"]');
            t._sound = q('app-cherub-sound');
            t._sound.edit = change => t._edit(change);
            t._sound.editProject = change => {
                t.pause();
                return t._changed(t.project.editProject(change));
            };
            t._sound.addEventListener('decoded', () => t._renderLanes(t._members()));
            t._camera = null;
            t._through = '';
            t._view.addEventListener('change', () => {
                t._through = t._view.value;
                t._player.showCamera(t._through);
                t._renderFrame();
            });
            Object.entries(t._cameraFields).forEach(([name, input]) => { input.addEventListener('change', () => t._setCameraField(name, input)); });
            t._cameraEase.addEventListener('change', () => t._edit(scene => {
                cameraTracks(scene, t._camera).forEach(track => { track.keys.filter(key => key.frame === t._frame).forEach(key => { key.ease = t._cameraEase.value; }); });
            }));
            t._export = q('app-cherub-export');
            t._export.source = () => t._scene?.cast.length ? { scene: t.sceneData, drawings: t._data.drawings, sound: () => t._sound.mix(), name: core().slug(t._sceneName(), 'scene') } : null;
            t._data = null;
            t._scene = null;
            t._selected = null;
            t._frame = 0;
            t._loaded = '';
            t._buttons = {};
            t.template.querySelectorAll('button[data-action]').forEach(button => {
                t._buttons[button.dataset.action] = button;
                button.addEventListener('click', () => t._run(button.dataset.action));
            });
            t._input.addEventListener('change', () => {
                const files = [...t._input.files];
                t._input.value = '';
                if (files.length) t.importDrawing(files);
            });
            t._player.addEventListener('framechange', ev => {
                if (!t._player.playing) return;
                t._frame = ev.detail.frame;
                t._renderFrame();
            });
            t._player.addEventListener('pointerdown', ev => t._pointerDown(ev));
            t._slider.addEventListener('input', () => t.setFrame(+t._slider.value));
            Object.entries(t._fields).forEach(([name, input]) => { input.addEventListener('change', () => t._setField(name, input)); });
            t._ease.addEventListener('change', () => t._edit(scene => {
                ownTracks(scene, t._selected).forEach(track => { track.keys.filter(key => key.frame === t._frame && track.property !== 'layer').forEach(key => { key.ease = t._ease.value; }); });
            }));
            t._size.addEventListener('change', () => {
                const [width, height] = t._size.value.split('x').map(Number);
                t._edit(scene => core().resizeStage(scene, width, height));
            });
            const color = () => t._edit(scene => { scene.stage.background = t._clear.checked ? null : t._back.value; });
            t._back.addEventListener('change', () => { t._clear.checked = false; color(); });
            t._clear.addEventListener('change', color);
            t._timing.fps.addEventListener('change', () => t._setTiming('fps', 60));
            t._timing.frameCount.addEventListener('change', () => t._setTiming('frameCount', 36000));
            t._timing.twos.addEventListener('change', () => t._edit(scene => { scene.holdFrames = t._timing.twos.checked && scene.frameCount > 1 ? 2 : 1; }));
            t.addEventListener('keydown', ev => t._keydown(ev));
        },
        connected() {
            const t = this;
            customElements.whenDefined('app-cherub-sound').then(() => t._sound.accompany(t._player));
        },
        /** Forget what was selected, for another project. */
        reset() {
            const t = this;
            t.pause();
            Object.assign(t, { _selected: null, _camera: null, _through: '', _frame: 0, _loaded: '' });
            t._say('');
        },
        /** Show the project's open scene as it is now. */
        async refresh() {
            const t = this;
            t._sync();
            t._render();
            await t._show();
        },
        /** Take the open scene from the project. */
        _sync() {
            const t = this;
            if (typeof t.project?.readStage !== 'function') return;
            t._data = t.project.readStage();
            t._scene = t._data.scene;
            if (t._scene) t._scene.tracks ||= [];
            const cast = t._scene?.cast || [];
            cast.forEach(member => { Object.assign(member, { x: member.x || 0, y: member.y || 0, scale: member.scale ?? 1 }); });
            if (t._scene && !t._scene.cameras?.length) t._scene.cameras = [core().wholeStage(t._scene.stage)];
            const cameras = t._scene?.cameras || [];
            cameras.forEach(camera => { camera.zoom ??= 1; });
            if (!cameras.some(camera => camera.id === t._camera)) t._camera = null;
            if (!cameras.some(camera => camera.id === t._through)) t._through = '';
            const { project, scene, sounds } = t._data;
            const used = new Set(project.scenes.flatMap(({ id }) => t.project.soundsOf(id)));
            t._sound.setScene({ project, scene, sounds, used });
            if (!cast.some(m => m.id === t._selected)) t._selected = t._data.castId;
            t._frame = Math.min(t._frame, Math.max(0, (t._scene?.frameCount || 1) - 1));
        },
        /** Select a cast member, by its id. The Rig and Animate tabs open on it. */
        async select(id) {
            const t = this;
            if (!t._scene?.cast.some(m => m.id === id)) return;
            t._selected = id;
            t._camera = null;
            t._render();
        },
        /** Select a camera, by its id, so dragging on the stage aims it. */
        selectCamera(id) {
            const t = this;
            t._camera = id;
            t._render();
        },
        pause() {
            const t = this;
            if (!t._player.playing) return;
            t._player.pause();
            t._place();
            t._render();
        },
        async play() {
            const t = this;
            if (!t._scene?.cast.length) return;
            await t._sound.ready();
            const still = !t._scene.tracks.length && !t._scene.sounds?.length;
            t._say(still ? 'Nothing in this scene moves yet. Select a character and press Animate to key its parts, or press Start moving here to move it across the stage.' : '');
            await t._player.updateStage(t._scene);
            t._player.play();
            t._render();
        },
        setFrame(frame) {
            const t = this;
            if (!t._scene) return;
            t.pause();
            t._frame = Math.max(0, Math.min(t._scene.frameCount - 1, Math.round(frame)));
            t._player.showFrame(t._frame);
            t._render();
        },
        /** Draw the scene, building it again only when more changed than where its members stand. */
        async _show() {
            const t = this;
            const scene = t._scene;
            const has = !!scene?.cast.length;
            t._empty.hidden = has;
            t._wrap.hidden = !has;
            if (!has) {
                t._loaded = '';
                return;
            }
            const needs = JSON.stringify([
                t._data.sceneId, scene.fps, scene.frameCount, scene.holdFrames, scene.stage, scene.cast.map(m => `${m.id}/${m.drawing}`).sort(),
                scene.tracks.filter(track => track.part), scene.cast.map(m => t._data.drawings[m.drawing]).map(d => [d.svg, d.rig]),
            ]);
            if (needs !== t._loaded) {
                t._loaded = needs;
                const result = await t._player.loadStage({ scene, drawings: t._data.drawings, whole: true });
                if (needs !== t._loaded) return;
                if (!result.ok) {
                    t._loaded = '';
                    if (!/Replaced/.test(result.error)) t._say(`Could not show the scene: ${result.error}`, 'danger');
                    return;
                }
                t._player.showFrame(t._frame);
            }
            t._player.showCamera(t._through);
            await t._place();
            t._render();
        },
        /** Put the members where the scene has them now. While editing, on every frame, so a key on any of them shows. */
        async _place() {
            const t = this;
            if (!t._scene || !t._loaded) return;
            const result = await t._player.updateStage({ ...t._scene, holdFrames: 1 });
            if (!result.ok && !/Replaced/.test(result.error)) t._say(`Could not show the scene: ${result.error}`, 'danger');
        },
        // ----- Changing the scene -----
        /** Change the open scene, as one step that Undo takes back. */
        async _edit(change) {
            const t = this;
            if (!t._scene) return;
            t.pause();
            change(t._scene);
            await t._changed(t.project.putScene(t._scene));
        },
        /** Wait for a change to be stored and shown. Poses are read from what is shown, so the next change waits for this. */
        _changed(work) {
            const t = this;
            const showing = (async () => {
                try {
                    await work;
                } catch (ex) {
                    t._say(`That didn't work: ${ex?.message || ex}`, 'danger');
                }
                await t.refresh();
            })();
            t._showing = showing;
            t._waiting = true;
            showing.finally(() => { if (t._showing === showing) t._waiting = false; });
            return showing;
        },
        _pose(frame = this._frame, id = this._selected) {
            const t = this;
            const table = t._player.stageTable;
            const member = t._scene?.cast.find(m => m.id === id);
            if (!member || !table?.cast.includes(member.id)) return null;
            return poseOf(t._scene, table, member.id, frame, t._data.drawings[member.drawing].box);
        },
        async _setField(name, input) {
            const t = this;
            const value = parseFloat(input.value);
            const [id, frame] = [t._selected, t._frame];
            t.pause();
            await t._showing;
            const pose = t._pose(frame, id);
            if (!pose || !Number.isFinite(value) || (name === 'size' && !(value > 0 && value <= 10000))) {
                t._say(name === 'size' ? 'Size must be above 0 and up to 10,000%.' : 'Enter a number.', 'warning');
                t._render();
                return;
            }
            t._say('');
            const wanted = name === 'size' ? value / 100 : name === 'opacity' ? Math.max(0, Math.min(1, value)) : value;
            await t._edit(scene => setPose(scene, id, frame, pose, { [name]: wanted }));
        },
        async _setCameraField(name, input) {
            const t = this;
            const value = parseFloat(input.value);
            const [id, frame] = [t._camera, t._frame];
            if (!Number.isFinite(value) || (name === 'zoom' && !(value >= 0.1 && value <= 100))) {
                t._say(name === 'zoom' ? 'Zoom must be from 0.1 to 100.' : 'Enter a number.', 'warning');
                t._render();
                return;
            }
            t._say('');
            t.pause();
            await t._showing;
            await t._edit(scene => aim(scene, id, frame, { [name]: value }));
        },
        _addCamera() {
            const t = this;
            const [base, name, aspect] = SHAPES.find(([shape]) => shape === t._shape.value);
            t._edit(scene => {
                const id = core().freeId(base, scene.cameras.map(camera => camera.id));
                const { width, height } = scene.stage;
                scene.cameras.push({ id, name: `${name}${id.slice(base.length).replace('-', ' ')}`, aspect, x: width / 2, y: height / 2, zoom: 1 });
                t._camera = id;
            });
        },
        _setTiming(name, max) {
            const t = this;
            const value = parseInt(t._timing[name].value, 10);
            if (!(value >= 1 && value <= max)) {
                t._say(`${name === 'fps' ? 'Frames per second' : 'Length'} must be from 1 to ${max.toLocaleString()}.`, 'warning');
                t._render();
                return;
            }
            t._say('');
            t._edit(scene => {
                scene[name] = value;
                scene.holdFrames = Math.min(scene.holdFrames || 1, scene.frameCount);
            });
        },
        /** Put one of the project's drawings on the stage. */
        addMember(drawingId, tracks) {
            const t = this;
            t.pause();
            return t._changed(t.project.editProject((project, files) => {
                const drawing = project.drawings.find(d => d.id === drawingId);
                t._selected = t._putOnStage(project, files, drawing, tracks);
                return { sceneId: t._openSceneId, castId: t._selected };
            }));
        },
        _putOnStage(project, files, drawing, tracks = []) {
            const t = this;
            const { drawingBox, drawingPaths, placeMember, resizeStage, scenePath } = core();
            t._openSceneId = t._data.sceneId;
            if (!project.scenes.length) {
                project.scenes.push({ id: 'scene-1', name: 'Scene 1' });
                t._openSceneId = 'scene-1';
            }
            const path = scenePath(t._openSceneId);
            const scene = files.has(path) ? JSON.parse(files.get(path)) : t._newScene();
            const boxOf = id => drawingBox(files.get(drawingPaths.svg(id)));
            const [only] = scene.cast;
            if (scene.cast.length === 1) {
                // A project starts with a stage cut to its one drawing, which has no room for anyone else.
                const box = boxOf(only.drawing);
                if (scene.stage.width === box[2] && scene.stage.height === box[3]) {
                    resizeStage(scene, 1920, 1080);
                    t._say('The stage was cut to one drawing, so it is now 1920 × 1080. You can change that under Stage.');
                }
            }
            if (project.name === 'Untitled project') project.name = drawing.name;
            const id = placeMember(scene, drawing.id, boxOf(drawing.id), drawing.kind);
            scene.tracks.push(...tracks.map(({ part, property, keys }) => ({ cast: id, part, property, keys })));
            files.set(path, JSON.stringify(scene, null, 2));
            return id;
        },
        _newScene() {
            const t = this;
            const { fps = 24, frameCount = 48, holdFrames = 1, stage = { width: 1920, height: 1080, background: '#ffffff' } } = t._scene || {};
            // The same cameras, so every scene of a story exports to the same shapes, but not aimed at anything yet.
            const cameras = (t._scene?.cameras || [core().wholeStage(stage)]).map(({ id, name, aspect }) => ({ id, name, aspect, x: stage.width / 2, y: stage.height / 2, zoom: 1 }));
            return { formatVersion: 2, fps, frameCount, holdFrames, stage: { ...stage }, cast: [], cameras, tracks: [], sounds: [] };
        },
        /** Add an .svg, with its .rig.json if it has one, to the project and to the stage. */
        async importDrawing(files) {
            const t = this;
            try {
                const svgFile = files.find(file => /\.svg$/i.test(file.name));
                if (!svgFile) throw new Error('choose an .svg, with its .rig.json if it has one');
                const rigFile = files.find(file => /\.json$/i.test(file.name));
                let rig = null;
                if (rigFile) {
                    try {
                        rig = JSON.parse(await rigFile.text());
                    } catch {
                        throw new Error(`${rigFile.name} is damaged`);
                    }
                }
                await t.addDrawing({ svg: await svgFile.text(), rig, name: svgFile.name.replace(/\.svg$/i, ''), kind: t._importKind.value });
            } catch (ex) {
                t._say(`Could not import ${files.map(file => file.name).join(', ')}: ${ex?.message || ex}`, 'danger');
            }
        },
        addDrawing({ svg, rig, name, kind = 'character', tracks }) {
            const t = this;
            const { drawingPaths, freeId, sanitizeSvg, slug, titleOf } = core();
            const parts = rig ? rig.parts : {};
            if (rig && (rig.formatVersion !== 1 || !parts || typeof parts !== 'object' || Array.isArray(parts))) throw new Error('its rig is not in a format the studio reads');
            const clean = new XMLSerializer().serializeToString(sanitizeSvg(svg));
            t.pause();
            t._say('');
            return t._changed(t.project.editProject((project, files) => {
                const wanted = slug(name, 'drawing');
                const id = freeId(wanted, project.drawings.map(d => d.id));
                const drawing = { id, name: `${titleOf(wanted)}${id === wanted ? '' : id.slice(wanted.length).replace('-', ' ')}`, kind };
                project.drawings.push(drawing);
                files.set(drawingPaths.svg(id), clean);
                files.set(drawingPaths.rig(id), JSON.stringify({ formatVersion: 1, svg: 'drawing.svg', parts }, null, 2));
                t._selected = t._putOnStage(project, files, drawing, tracks);
                return { sceneId: t._openSceneId, castId: t._selected };
            }));
        },
        async _addSample() {
            const t = this;
            const read = async (file, kind) => {
                const response = await fetch(`/animations/${file}`, { cache: 'no-cache' });
                if (!response.ok) throw new Error(`the sample is missing (${response.status})`);
                return response[kind]();
            };
            const existing = t._data?.project.drawings.find(d => d.id === 'blue-cherub');
            if (existing) {
                const { tracks } = await read('blue-cherub-idle.scene.json', 'json');
                // His rig may have been changed here, so only the parts it still has can move.
                const { parts } = t._data.drawings[existing.id].rig;
                await t.addMember(existing.id, tracks.filter(track => parts[track.part]));
                return;
            }
            const [svg, rig, scene] = await Promise.all([read('blue-cherub.svg', 'text'), read('blue-cherub.rig.json', 'json'), read('blue-cherub-idle.scene.json', 'json')]);
            await t.addDrawing({ svg, rig, name: 'blue-cherub', tracks: scene.tracks });
        },
        _deleteDrawing(id) {
            const t = this;
            const { drawingPaths } = core();
            return t._changed(t.project.editProject((project, files) => {
                project.drawings = project.drawings.filter(d => d.id !== id);
                [drawingPaths.svg, drawingPaths.rig, drawingPaths.library].forEach(path => { files.delete(path(id)); });
            }));
        },
        /** Move a member one step nearer (1) or further back (-1). */
        _reorder(step) {
            const t = this;
            const from = t._scene?.cast.findIndex(m => m.id === t._selected) ?? -1;
            const to = from + step;
            if (from < 0 || to < 0 || to >= t._scene.cast.length) return;
            t._edit(scene => { scene.cast.splice(to, 0, ...scene.cast.splice(from, 1)); });
        },
        _duplicate() {
            const t = this;
            t._edit(scene => {
                const at = scene.cast.findIndex(m => m.id === t._selected);
                const member = scene.cast[at];
                const id = core().freeId(member.drawing, scene.cast.map(m => m.id));
                const shift = round(scene.stage.width * 0.15);
                scene.cast.splice(at + 1, 0, { ...member, id, x: round(member.x + shift) });
                const tracks = copy(scene.tracks.filter(track => track.cast === member.id));
                tracks.filter(track => !track.part && track.property === 'x').forEach(track => { track.keys.forEach(key => { key.value = round(key.value + shift); }); });
                scene.tracks.push(...tracks.map(track => ({ ...track, cast: id })));
                t._selected = id;
            });
        },
        _remove() {
            const t = this;
            const id = t._selected;
            t._edit(scene => {
                const at = scene.cast.findIndex(m => m.id === id);
                scene.cast.splice(at, 1);
                scene.tracks = scene.tracks.filter(track => track.cast !== id);
                t._selected = (scene.cast[at] || scene.cast.at(-1))?.id || null;
            });
        },
        /** Run a change to the project's list of scenes. */
        _changeScenes(change) {
            const t = this;
            t.pause();
            t._say('');
            return t._changed(t.project.editProject((project, files) => change(project, files, project.scenes.findIndex(s => s.id === t._data.sceneId))));
        },
        _addScene(asCopy) {
            const t = this;
            return t._changeScenes((project, files, at) => {
                const { freeId, scenePath } = core();
                const id = freeId(`scene-${project.scenes.length + 1}`, project.scenes.map(s => s.id));
                const name = asCopy ? `${project.scenes[at].name.slice(0, 70)} copy` : `Scene ${project.scenes.length + 1}`;
                files.set(scenePath(id), asCopy ? files.get(scenePath(t._data.sceneId)) : JSON.stringify(t._newScene(), null, 2));
                project.scenes.splice(at + 1, 0, { id, name });
                if (!asCopy) t._selected = null;
                return { sceneId: id, castId: t._selected };
            });
        },
        async openScene(id) {
            const t = this;
            t.reset();
            await t._changed(t.project.openScene(id));
        },
        _askName(label, name, change) {
            const t = this;
            webui.dialog.prompt(label, name, value => {
                const next = (value || '').trim().slice(0, 80);
                if (next && next !== name) change(next);
                return true;
            }, () => { })?.catch?.(() => { });
            return t;
        },
        async _run(action) {
            const t = this;
            const [id, frame] = [t._selected, t._frame];
            await t._showing;
            const pose = t._pose(frame, id);
            const last = (t._scene?.frameCount || 1) - 1;
            const lens = t._camera;
            const view = lens && t._player.stageTable?.cameras.includes(lens) ? viewOf(t._scene, t._player.stageTable, lens, frame) : null;
            const actions = {
                'camera-add': () => t._addCamera(),
                'camera-rename': () => t._askName('Camera name', t._scene.cameras.find(c => c.id === lens).name || lens, name => t._edit(scene => { scene.cameras.find(c => c.id === lens).name = name; })),
                'camera-remove': () => t._edit(scene => {
                    scene.cameras = scene.cameras.filter(camera => camera.id !== lens);
                    scene.tracks = scene.tracks.filter(track => track.camera !== lens);
                }),
                'camera-key': () => view && t._edit(scene => aim(scene, lens, frame, { x: view.x, y: view.y, zoom: view.zoom }, true)),
                'camera-delete-key': () => view && t._edit(scene => {
                    cameraTracks(scene, lens).forEach(track => { track.keys = track.keys.filter(key => key.frame !== frame); });
                    scene.tracks = scene.tracks.filter(track => track.keys.length);
                    if (!cameraTracks(scene, lens).length) holdCamera(scene, lens, view);
                }),
                'camera-still': () => view && t._edit(scene => holdCamera(scene, lens, view)),
                undo: () => t._changed(t.project.undoStage()),
                redo: () => t._changed(t.project.undoStage(true)),
                import: () => t._input.click(),
                sample: () => t._addSample(),
                'scene-new': () => t._addScene(false),
                'scene-copy': () => t._addScene(true),
                'scene-rename': () => t._askName('Scene name', t._sceneName(), name => t._changeScenes((project, _files, at) => { project.scenes[at].name = name; })),
                'scene-earlier': () => t._changeScenes((project, _files, at) => { project.scenes.splice(at - 1, 0, ...project.scenes.splice(at, 1)); }),
                'scene-later': () => t._changeScenes((project, _files, at) => { project.scenes.splice(at + 1, 0, ...project.scenes.splice(at, 1)); }),
                'scene-delete': async () => {
                    const name = t._sceneName();
                    t._selected = null;
                    await t._changeScenes((project, files, at) => {
                        const [gone] = project.scenes.splice(at, 1);
                        files.delete(core().scenePath(gone.id));
                        return { sceneId: project.scenes[Math.min(at, project.scenes.length - 1)].id, castId: null };
                    });
                    t._say(`Deleted ${name}. Undo brings it back.`);
                },
                forward: () => t._reorder(1),
                backward: () => t._reorder(-1),
                duplicate: () => t._duplicate(),
                remove: () => t._remove(),
                flip: () => pose && t._edit(scene => flip(scene, t._player.stageTable, id, frame, t._boxOf(id))),
                'edit-rig': () => t.dispatchEvent(new CustomEvent('edit-member', { detail: { tab: 'rig' } })),
                'edit-animation': () => t.dispatchEvent(new CustomEvent('edit-member', { detail: { tab: 'animate' } })),
                key: () => pose && t._edit(scene => keyPose(scene, id, frame, pose)),
                'delete-key': () => pose && t._edit(scene => {
                    ownTracks(scene, id).forEach(track => { track.keys = track.keys.filter(key => key.frame !== frame); });
                    scene.tracks = scene.tracks.filter(track => track.keys.length);
                    if (!trackOf(scene, id, 'x')) holdPose(scene, id, pose);
                }),
                still: () => pose && t._edit(scene => holdPose(scene, id, pose)),
                first: () => t.setFrame(0),
                prev: () => t.setFrame(t._frame - 1),
                play: () => t._player.playing ? t.pause() : t.play(),
                next: () => t.setFrame(t._frame + 1),
                last: () => t.setFrame(last),
            };
            try {
                await actions[action]();
            } catch (ex) {
                t._say(`That didn't work: ${ex?.message || ex}`, 'danger');
            }
        },
        // ----- Mouse, touch, and keyboard -----
        _pointerDown(ev) {
            const t = this;
            if (!t._scene || ev.button !== 0) return;
            const place = ev.composedPath().find(node => node instanceof Element && node.dataset?.cast);
            t._wrap.focus({ preventScroll: true });
            if (t._camera) {
                t._dragCamera(ev);
                return;
            }
            if (!place) return;
            ev.preventDefault();
            t.pause();
            const id = place.dataset.cast;
            // The first press selects, and the next drags, so a crowded stage doesn't move by accident.
            if (id !== t._selected) {
                t.select(id);
                return;
            }
            const screen = t._player.svgElement?.getScreenCTM();
            const from = t._pose();
            if (!screen || !from) return;
            // Still showing the last change, so where it stands isn't known yet.
            if (t._waiting) return;
            const toStage = screen.inverse();
            const point = e => new DOMPoint(e.clientX, e.clientY).matrixTransform(toStage);
            const start = point(ev);
            let moved = false;
            let placing = false;
            ev.target.setPointerCapture?.(ev.pointerId);
            const move = e => {
                const p = point(e);
                if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * screen.a < 3) return;
                moved = true;
                setPose(t._scene, id, t._frame, from, { feetX: from.feetX + p.x - start.x, feetY: from.feetY + p.y - start.y });
                // One at a time keeps dragging smooth in long scenes.
                if (placing) return;
                placing = true;
                t._place().then(() => {
                    placing = false;
                    t._renderOverlay();
                });
            };
            const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                if (moved) t._edit(() => { });
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        },
        /** Aim the selected camera by dragging anywhere on the stage. */
        _dragCamera(ev) {
            const t = this;
            ev.preventDefault();
            t.pause();
            const screen = t._player.svgElement?.getScreenCTM();
            if (!screen || t._waiting) return;
            const id = t._camera;
            const from = viewOf(t._scene, t._player.stageTable, id, t._frame);
            // Looking through it, the picture moves under the pointer, so measure on the screen, and drag the picture.
            const way = t._through === id ? -1 : 1;
            let moved = false;
            let placing = false;
            const move = e => {
                const [dx, dy] = [e.clientX - ev.clientX, e.clientY - ev.clientY];
                if (!moved && Math.hypot(dx, dy) < 3) return;
                moved = true;
                aim(t._scene, id, t._frame, { x: from.x + way * dx / screen.a, y: from.y + way * dy / screen.d });
                if (placing) return;
                placing = true;
                t._place().then(() => {
                    placing = false;
                    t._renderOverlay();
                });
            };
            const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                if (moved) t._edit(() => { });
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        },
        _keydown(ev) {
            const t = this;
            const target = ev.composedPath()[0];
            const key = ev.key.toLowerCase();
            if (target.matches?.('input:not([type="range"]):not([type="checkbox"]), select, textarea')) return;
            let action = null;
            if (ev.ctrlKey || ev.metaKey) {
                if (key === 'z') action = ev.shiftKey ? 'redo' : 'undo';
                if (key === 'y') action = 'redo';
            } else if (!ev.altKey) {
                action = { ',': 'prev', '.': 'next', k: t._camera ? 'camera-key' : 'key' }[key] || null;
                if (key === ' ' && !target.matches?.('button, summary, input')) action = 'play';
            }
            if (!action || t._buttons[action].disabled) return;
            ev.preventDefault();
            t._run(action);
        },
        // ----- Display -----
        _say(message, theme = 'info') {
            this._message = message;
            if (typeof this._alert.setValue === 'function') this._alert.setValue(message, theme);
            this._alert.hidden = !message;
        },
        _sceneName() {
            return this._data?.project.scenes.find(s => s.id === this._data.sceneId)?.name || '';
        },
        _boxOf(id) {
            return this._data.drawings[this._scene.cast.find(m => m.id === id).drawing].box;
        },
        /** The cast, front first. Copies of a drawing take the number that ends their id. */
        _members() {
            const t = this;
            return (t._scene?.cast || []).map(({ id, drawing }) => {
                const name = t._data.project.drawings.find(d => d.id === drawing)?.name || drawing;
                const number = id.startsWith(`${drawing}-`) && id.slice(drawing.length + 1).match(/^\d+$/)?.[0];
                return { id, name: number ? `${name} ${number}` : name };
            }).reverse();
        },
        _render() {
            const t = this;
            const { el } = core() || {};
            if (!t._data || !el) return;
            const { project, sceneId } = t._data;
            const scene = t._scene;
            const members = t._members();
            t._scenes.replaceChildren(...project.scenes.map(({ id, name }) => el('li', {}, [
                el('button', { type: 'button', class: 'pick', 'aria-pressed': `${id === sceneId}`, title: name, text: name, click: () => { if (id !== sceneId) t.openScene(id); } }),
            ])));
            const at = project.scenes.findIndex(s => s.id === sceneId);
            const used = new Set();
            for (const { id } of project.scenes) t.project.castOf(id).forEach(drawing => { used.add(drawing); });
            t._drawingList.replaceChildren(...project.drawings.map(({ id, name, kind }) => el('li', {}, [
                el('span', { title: name, text: `${name}${kind === 'character' ? '' : ` (${KINDS[kind].toLowerCase()})`}` }),
                ...(used.has(id) ? [] : [el('button', { type: 'button', class: 'small', 'aria-label': `Delete ${name}`, text: 'Delete', click: () => t._deleteDrawing(id) })]),
                el('button', { type: 'button', class: 'small', 'aria-label': `Add ${name}`, text: 'Add', click: () => t.addMember(id) }),
            ])));
            t._cast.replaceChildren(...members.map(({ id, name }) => el('li', {}, [
                el('button', { type: 'button', class: 'pick', 'aria-pressed': `${id === t._selected && !t._camera}`, title: name, text: name, click: () => t.select(id) }),
            ])));
            if (!members.length) t._cast.append(el('li', { class: 'note', text: 'Nobody yet.' }));
            const cameras = scene?.cameras || [];
            const cameraName = camera => camera.name || camera.id;
            t._cameraList.replaceChildren(...cameras.map(camera => el('li', {}, [
                el('button', { type: 'button', class: 'pick', 'aria-pressed': `${camera.id === t._camera}`, title: cameraName(camera), text: cameraName(camera), click: () => t.selectCamera(camera.id) }),
            ])));
            t._view.replaceChildren(new Option('Whole stage', ''), ...cameras.map(camera => new Option(cameraName(camera), camera.id)));
            t._view.value = t._through;
            const steps = t.project.stageSteps;
            const front = scene?.cast.findIndex(m => m.id === t._selected) ?? -1;
            const off = {
                undo: !steps.undo, redo: !steps.redo, 'scene-new': !project.scenes.length, 'scene-copy': !scene, 'scene-rename': !scene,
                'scene-earlier': at <= 0, 'scene-later': at < 0 || at === project.scenes.length - 1, 'scene-delete': project.scenes.length < 2,
                forward: front < 0 || front === scene.cast.length - 1, backward: front <= 0,
                'camera-add': !scene, 'camera-remove': cameras.length < 2,
            };
            Object.entries(off).forEach(([name, disabled]) => { t._buttons[name].disabled = disabled; });
            ['first', 'prev', 'play', 'next', 'last'].forEach(name => { t._buttons[name].disabled = !members.length; });
            t._buttons.play.innerText = t._player.playing ? 'Pause' : 'Play';
            t._panel.hidden = front < 0 || !!t._camera;
            t._cameraPanel.hidden = !t._camera;
            for (const input of [t._size, t._back, t._clear, t._slider, ...Object.values(t._timing)]) input.disabled = !scene;
            if (scene) {
                const { width, height, background } = scene.stage;
                const sizes = SIZES.some(([w, h]) => w === width && h === height) ? SIZES : [[width, height, 'Now'], ...SIZES];
                t._size.replaceChildren(...sizes.map(([w, h, name]) => new Option(`${name}, ${w} × ${h}`, `${w}x${h}`)));
                t._size.value = `${width}x${height}`;
                t._clear.checked = !background;
                if (/^#[0-9a-f]{6}$/i.test(background || '')) t._back.value = background;
                t._timing.fps.value = scene.fps;
                t._timing.frameCount.value = scene.frameCount;
                t._timing.twos.checked = (scene.holdFrames || 1) > 1;
                t._slider.max = scene.frameCount - 1;
                const [across, down] = scene.cameras?.[0]?.aspect || [width, height];
                if (typeof t._export.describe === 'function') {
                    t._export.describe({
                        aspect: across / down, frameCount: scene.frameCount, fps: scene.fps,
                        cameras: cameras.map(camera => ({ id: camera.id, name: cameraName(camera), aspect: camera.aspect[0] / camera.aspect[1] })),
                    });
                }
            }
            t._renderLanes(members);
            t._renderFrame();
        },
        _renderFrame() {
            const t = this;
            const scene = t._scene;
            t._slider.value = t._frame;
            t._sound.setFrame(t._frame);
            t._frameText.innerText = scene ? `Frame ${t._frame} of ${scene.frameCount - 1} (${(t._frame / scene.fps).toFixed(2)} s)` : '';
            t._lanes.querySelectorAll('.playhead').forEach(line => { line.style.left = `${100 * t._frame / Math.max(1, (scene?.frameCount || 1) - 1)}%`; });
            t._renderOverlay();
            t._renderCamera();
            const pose = t._player.playing ? null : t._pose();
            if (!pose) return;
            const moving = moves(scene, t._selected);
            const keys = ownTracks(scene, t._selected).flatMap(track => track.keys.filter(key => key.frame === t._frame && track.property !== 'layer'));
            const values = { feetX: round(pose.feetX, 1), feetY: round(pose.feetY, 1), size: round(pose.scaleY * 100, 1), rotate: round(pose.rotate, 1), opacity: round(pose.opacity, 2), layer: pose.layer };
            for (const [name, input] of Object.entries(t._fields)) if (t.shadowRoot?.activeElement !== input || input.value !== `${values[name]}`) input.value = values[name];
            t._panel.querySelector('h2').innerText = t._members().find(m => m.id === t._selected)?.name || '';
            t._panel.querySelector('.moving').innerText = !moving ? 'Stands still. Changes here last the whole scene.'
                : keys.length ? `Moves. Changes here go in its key at frame ${t._frame}.` : `Moves. A change here adds a key at frame ${t._frame}.`;
            t._buttons.key.innerText = moving ? 'Key here' : 'Start moving here';
            t._buttons.key.disabled = moving && keys.length >= KEYED.length;
            t._buttons['delete-key'].hidden = t._buttons.still.hidden = !moving;
            t._buttons['delete-key'].disabled = !keys.length;
            t._ease.closest('label').hidden = !moving || !keys.length;
            if (keys.length) t._ease.value = keys[0].ease || 'inOut';
        },
        _renderCamera() {
            const t = this;
            const table = t._player.stageTable;
            if (!t._camera || t._player.playing || !table?.cameras.includes(t._camera)) return;
            const scene = t._scene;
            const view = viewOf(scene, table, t._camera, t._frame);
            const tracks = cameraTracks(scene, t._camera);
            const keys = tracks.flatMap(track => track.keys.filter(key => key.frame === t._frame));
            const moving = tracks.length > 0;
            const camera = scene.cameras.find(c => c.id === t._camera);
            t._cameraPanel.querySelector('h2').innerText = `Camera: ${camera.name || camera.id}`;
            t._cameraPanel.querySelector('.moving').innerText = !moving ? 'Stays still. Drag on the stage to aim it.'
                : keys.length ? `Moves. Changes here go in its key at frame ${t._frame}.` : `Moves. A change here adds a key at frame ${t._frame}.`;
            t._cameraFields.x.value = round(view.x, 1);
            t._cameraFields.y.value = round(view.y, 1);
            t._cameraFields.zoom.value = round(view.zoom, 2);
            t._buttons['camera-key'].innerText = moving ? 'Key here' : 'Start moving here';
            t._buttons['camera-key'].disabled = moving && keys.length >= 3;
            t._buttons['camera-delete-key'].hidden = t._buttons['camera-still'].hidden = !moving;
            t._buttons['camera-delete-key'].disabled = !keys.length;
            t._cameraEase.closest('label').hidden = !moving || !keys.length;
            if (keys.length) t._cameraEase.value = keys[0].ease || 'inOut';
        },
        _renderLanes(members) {
            const t = this;
            const { el } = core() || {};
            if (!el || !t._scene) return;
            const scene = t._scene;
            const last = Math.max(1, scene.frameCount - 1);
            const framesOf = tracks => [...new Set(tracks.flatMap(track => track.keys.map(key => key.frame)))].filter(frame => frame <= last);
            const lane = (name, selected, children) => el('div', { class: `track${selected ? ' selected' : ''}` }, [
                el('span', { class: 'track-name', title: name, text: name }),
                el('div', { class: 'lane' }, [...children, el('div', { class: 'playhead', style: `left:${100 * t._frame / last}%` })]),
            ]);
            const keys = (name, selected, frames, pick) => lane(name, selected, frames.map(frame => el('button', {
                type: 'button', class: `key${frame === t._frame && selected ? ' current' : ''}`, style: `left:${100 * frame / last}%`,
                'aria-label': `${name} key at frame ${frame}`, click: () => { pick(); t.setFrame(frame); },
            })));
            const shown = scene.cameras.filter(camera => scene.cameras.length > 1 || cameraTracks(scene, camera.id).length);
            t._lanes.replaceChildren(
                ...members.map(({ id, name }) => keys(name, id === t._selected && !t._camera, moves(scene, id) ? framesOf(ownTracks(scene, id)) : [], () => t.select(id))),
                ...shown.map(({ id, name }) => keys(`Camera: ${name || id}`, id === t._camera, framesOf(cameraTracks(scene, id)), () => t.selectCamera(id))),
                ...(t._sound.clips || []).map(clip => lane(clip.name, clip.id === t._sound.selected, [t._clipBar(clip, last)])),
            );
        },
        /** A sound's bar on the timeline: as long as it plays, with its loudness drawn in it. Drag it to move it. */
        _clipBar(clip, last) {
            const t = this;
            const { el } = core();
            const bar = el('button', {
                type: 'button', class: 'clip', 'aria-label': `${clip.name} from frame ${clip.frame}`, 'aria-pressed': `${clip.id === t._sound.selected}`,
                style: `left:${100 * clip.frame / last}%;width:${100 * Math.min(clip.frames, last - clip.frame) / last}%`,
                click: () => {
                    t._sound.select(clip.id);
                    t._renderLanes(t._members());
                },
            });
            if (clip.peaks.length > 1) {
                const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                // What runs past the last frame isn't heard, so it isn't drawn.
                const peaks = clip.peaks.slice(0, Math.max(2, Math.ceil(clip.peaks.length * Math.min(1, (last - clip.frame) / clip.frames))));
                svg.setAttribute('viewBox', `0 -1 ${peaks.length} 2`);
                svg.setAttribute('preserveAspectRatio', 'none');
                svg.setAttribute('aria-hidden', 'true');
                path.setAttribute('d', `M${peaks.map((peak, i) => `${i},${-round(peak)}`).join('L')}L${peaks.map((peak, i) => `${i},${round(peak)}`).reverse().join('L')}Z`);
                svg.append(path);
                bar.append(svg);
            }
            bar.addEventListener('pointerdown', ev => {
                if (ev.button !== 0) return;
                const perFrame = bar.parentElement.getBoundingClientRect().width / last;
                let frame = clip.frame;
                const move = e => {
                    frame = Math.max(0, Math.min(last, clip.frame + Math.round((e.clientX - ev.clientX) / perFrame)));
                    bar.style.left = `${100 * frame / last}%`;
                };
                const up = () => {
                    window.removeEventListener('pointermove', move);
                    window.removeEventListener('pointerup', up);
                    window.removeEventListener('pointercancel', up);
                    if (frame !== clip.frame) t._sound.moveClip(clip.id, frame);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
                window.addEventListener('pointercancel', up);
            });
            return bar;
        },
        _renderOverlay() {
            const t = this;
            const table = t._player.stageTable;
            const draw = points => {
                t._overlay.toggleAttribute('hidden', !points);
                if (!points) return;
                t._overlay.setAttribute('viewBox', t._player.svgElement.getAttribute('viewBox'));
                for (const outline of t._overlay.children) outline.setAttribute('points', points);
            };
            if (!t._scene || !table || t._player.playing) {
                draw('');
                return;
            }
            if (t._camera && table.cameras.includes(t._camera)) {
                const { left, top, width, height } = viewOf(t._scene, table, t._camera, t._frame);
                const [right, bottom] = [left + width, top + height];
                draw(t._through === t._camera ? '' : `${left},${top} ${right},${top} ${right},${bottom} ${left},${bottom}`);
                return;
            }
            const member = t._scene.cast.find(m => m.id === t._selected);
            if (!member || !table.cast.includes(member.id)) {
                draw('');
                return;
            }
            const { a, b, c, d, x, y } = placeAt(table, member.id, t._frame);
            const [bx, by, bw, bh] = t._boxOf(member.id);
            const corners = [[bx, by], [bx + bw, by], [bx + bw, by + bh], [bx, by + bh]];
            draw(corners.map(([px, py]) => `${round(a * px + c * py + x)},${round(b * px + d * py + y)}`).join(' '));
        },
        shadowTemplate: `
<div class="toolbar">
<button type="button" data-action="undo" aria-keyshortcuts="Control+Z">Undo</button>
<button type="button" data-action="redo" aria-keyshortcuts="Control+Y">Redo</button>
<label>View <select name="view"></select></label>
</div>
<webui-alert hidden></webui-alert>
<div class="main">
<div class="side">
<section aria-labelledby="scenes-title">
<h2 id="scenes-title">Scenes</h2>
<ul class="parts scenes"></ul>
<div class="row">
<button type="button" data-action="scene-new">New scene</button>
<button type="button" data-action="scene-copy">Copy</button>
<button type="button" data-action="scene-rename">Rename</button>
<button type="button" data-action="scene-earlier">Earlier</button>
<button type="button" data-action="scene-later">Later</button>
<button type="button" data-action="scene-delete">Delete</button>
</div>
</section>
<section aria-labelledby="drawings-title">
<h2 id="drawings-title">Drawings</h2>
<ul class="parts drawings"></ul>
<div class="row">
<label>Import as <select name="import-kind">${Object.entries(KINDS).map(([kind, name]) => `<option value="${kind}">${name}</option>`).join('')}</select></label>
<button type="button" data-action="import">Import drawing</button>
<button type="button" data-action="sample">Add Blue Cherub</button>
</div>
<input type="file" name="drawing-files" accept=".svg,.json,image/svg+xml,application/json" multiple hidden>
</section>
<section aria-label="Sounds"><app-cherub-sound></app-cherub-sound></section>
</div>
<div class="side middle">
<section aria-label="Stage">
<div class="stage-wrap" tabindex="0" role="group" aria-label="Stage. Press on someone to select them, then drag to move them.">
<app-cherub-player no-controls label="The scene"></app-cherub-player>
<svg class="overlay" aria-hidden="true"><polygon class="halo"></polygon><polygon></polygon></svg>
</div>
<p class="note empty">Nobody is on this stage yet. Add a drawing from the list, or import one.</p>
</section>
<section class="timeline" aria-label="Scene timeline">
<div class="transport">
<button type="button" data-action="first" aria-label="First frame">⏮</button>
<button type="button" data-action="prev" aria-label="Previous frame" aria-keyshortcuts=",">◀</button>
<button type="button" data-action="play" aria-keyshortcuts="Space">Play</button>
<button type="button" data-action="next" aria-label="Next frame" aria-keyshortcuts=".">▶</button>
<button type="button" data-action="last" aria-label="Last frame">⏭</button>
<span class="frame-text" aria-live="off"></span>
<span class="gap"></span>
<label>Frames per second <input type="number" name="fps" min="1" max="60" step="1"></label>
<label>Length (frames) <input type="number" name="length" min="1" max="36000" step="1"></label>
<label class="check"><input type="checkbox" name="twos"> Animate on twos</label>
</div>
<div class="scrub"><span class="track-name"></span><input type="range" name="frame" min="0" max="47" step="1" value="0" aria-label="Frame"></div>
<div class="lanes"></div>
</section>
</div>
<div class="side">
<section aria-labelledby="cast-title">
<h2 id="cast-title">On the stage, front first</h2>
<ul class="parts cast"></ul>
<div class="row">
<button type="button" data-action="forward">Forward</button>
<button type="button" data-action="backward">Backward</button>
</div>
</section>
<section aria-labelledby="cameras-title">
<h2 id="cameras-title">Cameras</h2>
<ul class="parts cameras"></ul>
<div class="row">
<label>Shape <select name="camera-shape">${SHAPES.map(([shape, name, [across, down]]) => `<option value="${shape}">${name} (${across}:${down})</option>`).join('')}</select></label>
<button type="button" data-action="camera-add">Add camera</button>
</div>
</section>
<section class="camera panel" aria-label="Selected camera" hidden>
<h2></h2>
<div class="row">
<button type="button" data-action="camera-rename">Rename</button>
<button type="button" data-action="camera-remove">Remove</button>
</div>
<p class="note moving"></p>
<div class="fields">
<div class="field"><label for="c-x">Middle X</label><input type="number" id="c-x" data-camera-field="x" step="any"></div>
<div class="field"><label for="c-y">Middle Y</label><input type="number" id="c-y" data-camera-field="y" step="any"></div>
<div class="field"><label for="c-zoom">Zoom</label><input type="number" id="c-zoom" data-camera-field="zoom" min="0.1" max="100" step="0.1"></div>
</div>
<label>From this key to the next <select name="camera-ease">${EASES.map(([value, name]) => `<option value="${value}">${name}</option>`).join('')}</select></label>
<div class="row">
<button type="button" data-action="camera-still">Stop moving</button>
<button type="button" data-action="camera-delete-key">Delete key</button>
<button type="button" data-action="camera-key" class="primary">Key here</button>
</div>
</section>
<section class="selected panel" aria-label="Selected">
<h2></h2>
<div class="row">
<button type="button" data-action="edit-rig">Edit rig</button>
<button type="button" data-action="edit-animation">Animate</button>
<button type="button" data-action="flip">Flip</button>
<button type="button" data-action="duplicate">Duplicate</button>
<button type="button" data-action="remove">Remove</button>
</div>
<p class="note moving"></p>
<div class="fields">
<div class="field"><label for="f-x">Feet X</label><input type="number" id="f-x" data-field="feetX" step="any"></div>
<div class="field"><label for="f-y">Feet Y</label><input type="number" id="f-y" data-field="feetY" step="any"></div>
<div class="field"><label for="f-size">Size (%)</label><input type="number" id="f-size" data-field="size" min="0" step="any"></div>
<div class="field"><label for="f-rotate">Rotate (°)</label><input type="number" id="f-rotate" data-field="rotate" step="any"></div>
<div class="field"><label for="f-opacity">Opacity</label><input type="number" id="f-opacity" data-field="opacity" min="0" max="1" step="0.1"></div>
<div class="field"><label for="f-layer">Layer</label><input type="number" id="f-layer" data-field="layer" step="1"></div>
</div>
<p class="note">A higher layer stands in front. Change it partway through to pass someone.</p>
<label>From this key to the next <select name="ease">${EASES.map(([value, name]) => `<option value="${value}">${name}</option>`).join('')}</select></label>
<div class="row">
<button type="button" data-action="still">Stop moving</button>
<button type="button" data-action="delete-key">Delete key</button>
<button type="button" data-action="key" class="primary" aria-keyshortcuts="K">Key here</button>
</div>
</section>
<section class="panel" aria-labelledby="stage-title">
<h2 id="stage-title">Stage</h2>
<label>Size <select name="stage-size"></select></label>
<label class="check">Background <input type="color" name="stage-color" value="#ffffff"></label>
<label class="check"><input type="checkbox" name="stage-clear"> No background</label>
</section>
<section>
<details><summary>Export the scene</summary>
<app-cherub-export></app-cherub-export>
</details>
</section>
</div>
</div>
<style type="text/css">
:host {
display:block;
--anim-border:color-mix(in srgb, currentColor 25%, transparent);
--name-width:9rem;
}
[hidden] {
display:none !important;
}
h2 {
font-size:1rem;
margin:0 0 0.5rem;
}
button, input, select {
font:inherit;
}
button {
padding:0.35rem 0.75rem;
border:1px solid var(--anim-border);
border-radius:0.35rem;
background:var(--color-background, #333);
color:var(--color-background-offset, #fff);
cursor:pointer;
}
button.primary, button[aria-pressed="true"] {
background:var(--color-primary, #0980a4);
color:var(--color-primary-offset, #fff);
border-color:transparent;
}
button:disabled {
opacity:0.5;
cursor:default;
}
button:focus-visible, input:focus-visible, select:focus-visible {
outline:3px solid var(--color-active, #0b78ce);
outline-offset:2px;
}
input[type="number"], input[type="text"], select {
width:100%;
box-sizing:border-box;
padding:0.3rem 0.4rem;
border:1px solid var(--anim-border);
border-radius:0.3rem;
background:var(--color-background, #333);
color:var(--color-background-offset, #fff);
}
.toolbar, .transport {
display:flex;
flex-wrap:wrap;
gap:0.4rem;
align-items:center;
}
.toolbar {
margin-bottom:0.75rem;
}
.gap {
flex:0 0 0.5rem;
}
.main {
display:grid;
grid-template-columns:minmax(9rem, 1fr) minmax(16rem, 3fr) minmax(13rem, 1fr);
gap:0.75rem;
align-items:start;
}
@media (max-width: 900px) {
.main {
grid-template-columns:1fr;
}
/* On a narrow page the stage comes first, with what's on it below. */
.middle {
order:-1;
}
}
section {
border:1px solid var(--anim-border);
border-radius:0.5rem;
padding:0.5rem;
min-width:0;
}
.parts {
list-style:none;
margin:0;
padding:0;
max-height:50vh;
overflow:auto;
}
.parts button {
width:100%;
text-align:start;
border:none;
background:transparent;
color:inherit;
}
.parts button[aria-pressed="true"] {
background:var(--color-primary, #0980a4);
color:var(--color-primary-offset, #fff);
}
.stage-wrap {
position:relative;
outline:none;
background:repeating-conic-gradient(#ffffff 0 25%, #e8e8e8 0 50%) 0 0 / 20px 20px;
border-radius:0.35rem;
touch-action:none;
}
.overlay {
position:absolute;
inset:0;
width:100%;
height:100%;
pointer-events:none;
overflow:visible;
}
.panel {
display:grid;
gap:0.5rem;
}
.panel p {
margin:0;
}
.fields {
display:grid;
grid-template-columns:1fr 1fr;
gap:0.4rem;
}
.field label {
display:block;
font-size:0.9em;
}
.field.keyed label {
font-weight:bold;
}
.row {
display:flex;
flex-wrap:wrap;
gap:0.5rem;
}
.note {
font-size:0.9em;
opacity:0.85;
}
/* Labels and notes that change from frame to frame stay on one line, so their height never depends on the font. */
.note.fixed, .field label {
white-space:nowrap;
overflow:hidden;
text-overflow:ellipsis;
}
.main > *, .side > *, .fields > * {
min-width:0;
}
.side {
display:grid;
gap:0.75rem;
min-width:0;
}
.field.wide {
grid-column:1 / -1;
}
.timeline {
display:grid;
gap:0.4rem;
}
.transport label {
display:flex;
align-items:center;
gap:0.35rem;
}
.transport input[type="number"] {
width:5rem;
}
.check input {
width:auto;
}
.frame-text {
min-width:12rem;
font-variant-numeric:tabular-nums;
}
.scrub, .track {
display:grid;
grid-template-columns:var(--name-width) 1fr;
gap:0.5rem;
align-items:center;
}
.scrub input {
width:100%;
margin:0;
}
.lanes {
position:relative;
display:grid;
gap:2px;
max-height:30vh;
overflow:auto;
}
.track-name {
overflow:hidden;
text-overflow:ellipsis;
white-space:nowrap;
font-size:0.9em;
}
.track.selected .track-name {
font-weight:bold;
}
.lane {
position:relative;
height:1.5rem;
margin-inline:0.5rem;
background:color-mix(in srgb, currentColor 8%, transparent);
border-radius:0.25rem;
}
.track.selected .lane {
background:color-mix(in srgb, var(--color-primary, #0980a4) 30%, transparent);
}
.key {
position:absolute;
top:50%;
width:0.9rem;
height:0.9rem;
padding:0;
transform:translate(-50%, -50%) rotate(45deg);
border-radius:0.1rem;
background:var(--color-background-offset, #fff);
border:2px solid var(--color-background, #333);
}
.key.current {
background:#ffcc00;
}
.playhead-track {
position:absolute;
inset:0 0 0 calc(var(--name-width) + 1rem);
margin-inline-end:0.5rem;
pointer-events:none;
}
.playhead {
position:absolute;
top:0;
bottom:0;
width:2px;
background:#ffcc00;
}
/* The native look ignores the background on some systems, such as WebKitGTK, leaving light text on a light box. */
select { appearance:none; -webkit-appearance:none; cursor:pointer; background-image:linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%); background-position:right calc(0.5em + 5px) center, right 0.5em center; background-size:5px 5px; background-repeat:no-repeat; padding-right:calc(1em + 10px); }
select option, select optgroup { color:#000; background-color:#fff; }
.overlay polygon {
fill:none;
stroke:#7d0b77;
stroke-width:2;
stroke-dasharray:6 4;
vector-effect:non-scaling-stroke;
}
.lane .clip {
position:absolute;
top:0;
bottom:0;
min-width:0.5rem;
padding:0;
overflow:hidden;
border:1px solid transparent;
border-radius:0.25rem;
background:color-mix(in srgb, var(--color-primary, #0980a4) 60%, transparent);
cursor:grab;
touch-action:none;
}
.lane .clip[aria-pressed="true"] {
border-color:#ffcc00;
}
.lane .clip svg {
display:block;
width:100%;
height:100%;
fill:var(--color-primary-offset, #fff);
opacity:0.8;
pointer-events:none;
}
.toolbar label {
display:flex;
align-items:center;
gap:0.4rem;
margin-inline-start:0.5rem;
}
/* A light line under the dashes, so the outline shows on dark and light drawings. */
.overlay .halo {
stroke:#ffffff;
stroke-width:4;
stroke-dasharray:none;
}
.parts li {
display:flex;
gap:0.35rem;
align-items:center;
}
.parts li > span, .parts li > button.pick {
flex:1;
min-width:0;
overflow:hidden;
text-overflow:ellipsis;
white-space:nowrap;
}
.parts .small {
width:auto;
flex:none;
padding:0.2rem 0.5rem;
border:1px solid var(--anim-border);
}
section .row {
margin-top:0.5rem;
}
details summary {
cursor:pointer;
font-weight:bold;
}
details summary:focus-visible, .stage-wrap:focus-visible {
outline:3px solid var(--color-active, #0b78ce);
outline-offset:2px;
}
.empty {
padding:2rem 1rem;
text-align:center;
}
input[type="color"] {
width:3rem;
padding:0;
}
</style>
`
    });
}
