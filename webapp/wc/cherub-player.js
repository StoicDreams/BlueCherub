/*!
 * Blue Cherub player: plays a Blue Cherub scene, either one rigged SVG character animated by keyframes (scene version 1)
 * or a stage with a cast of them, seen through a camera (scene version 2, from a .cherub project file).
 * The frame transforms come from the Rust scene evaluator in the web worker (webapp/src/scene.rs).
 * Copyright © 2026 Stoic Dreams - https://www.stoicdreams.com
 */
"use strict"
{
    const SVG_NS = 'http://www.w3.org/2000/svg';
    // Imported SVG is treated as hostile: only drawing elements are kept, and nothing that can run script or load files.
    const allowedElements = new Set([
        'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'defs', 'symbol', 'use',
        'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'title', 'desc', 'text', 'tspan',
        'filter', 'fegaussianblur', 'feoffset', 'feblend', 'feflood', 'fecomposite', 'femerge', 'femergenode', 'fecolormatrix',
    ]);
    const textElements = new Set(['title', 'desc', 'text', 'tspan']);
    const unsafeValue = /javascript:|data:|vbscript:|expression\s*\(/i;
    const urlReference = /url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi;

    function safeAttribute(name, value) {
        const lower = name.toLowerCase();
        if (lower.startsWith('on')) return false;
        if (unsafeValue.test(value)) return false;
        if (lower === 'href' || lower === 'xlink:href') return value.trim().startsWith('#');
        for (const match of value.matchAll(urlReference)) {
            if (!match[2].trim().startsWith('#')) return false;
        }
        return true;
    }

    // The looks a <style> rule can give a drawing that SVG also has attributes for.
    const styleAttributes = new Set([
        'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
        'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'color', 'opacity', 'display', 'visibility', 'clip-path', 'clip-rule',
        'mask', 'filter', 'paint-order', 'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'font-family', 'font-size',
        'font-weight', 'font-style', 'text-anchor', 'letter-spacing', 'word-spacing', 'dominant-baseline', 'vector-effect',
    ]);
    // Looks with no attribute of their own, which stay in the element's style.
    const styleOnly = new Set(['mix-blend-mode', 'isolation']);

    /** How strongly a simple selector applies, as one number: ids, then classes and attributes, then element names. */
    function specificity(selector) {
        const count = pattern => (selector.match(pattern) || []).length;
        return count(/#[\w-]+/g) * 10000 + count(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) * 100 + count(/(^|[\s>+~])[a-z][\w-]*/gi);
    }

    /** The plain rules in a style sheet's text. It's read in a document that is never shown, so it can't load anything. */
    function readRules(text) {
        const style = document.implementation.createHTMLDocument('').createElement('style');
        style.textContent = text;
        style.ownerDocument.head.append(style);
        return [...(style.sheet?.cssRules || [])].filter(rule => rule.selectorText && rule.style);
    }

    /**
     * Drawing tools such as Illustrator keep colors in a <style> element, which isn't kept, since its rules could reach
     * outside the drawing. Give each shape the looks its rules set, as attributes, which an element's own style still beats.
     */
    function applyStyleSheets(root) {
        const text = [...root.getElementsByTagNameNS(SVG_NS, 'style')].map(style => style.textContent).join('\n');
        if (!text.trim()) return;
        const looks = new Map();
        let order = 0;
        for (const rule of readRules(text)) {
            for (const selector of rule.selectorText.split(',').map(s => s.trim())) {
                order++;
                let matches;
                try {
                    matches = [...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector)];
                } catch {
                    continue;
                }
                const rank = specificity(selector);
                for (const name of [...styleAttributes, ...styleOnly]) {
                    const value = rule.style.getPropertyValue(name);
                    if (!value) continue;
                    const look = { value, important: rule.style.getPropertyPriority(name) === 'important', rank, order };
                    for (const el of matches) {
                        if (!looks.has(el)) looks.set(el, new Map());
                        const had = looks.get(el).get(name);
                        const wins = !had || (look.important !== had.important ? look.important : rank >= had.rank);
                        if (wins) looks.get(el).set(name, look);
                    }
                }
            }
        }
        for (const [el, found] of looks) {
            for (const [name, { value, important }] of found) {
                if (important) el.style.removeProperty(name);
                if (styleAttributes.has(name)) el.setAttribute(name, value);
                else if (!el.style.getPropertyValue(name)) el.style.setProperty(name, value);
            }
        }
    }

    /**
     * Animation sets the opacity and display attributes, which an element's own style would beat, and Inkscape writes both
     * in styles. Move them to attributes, which look the same and can be animated.
     */
    function freeAnimatedLooks(root) {
        for (const el of [root, ...root.querySelectorAll('[style]')]) {
            for (const name of ['opacity', 'display']) {
                const value = el.style?.getPropertyValue(name);
                if (!value) continue;
                el.setAttribute(name, value);
                el.style.removeProperty(name);
            }
            if (el.getAttribute('style') === '') el.removeAttribute('style');
        }
    }

    function cleanCopy(source, doc, removed) {
        const name = source.localName.toLowerCase();
        if (source.namespaceURI !== SVG_NS || !allowedElements.has(name)) {
            // Style rules are applied before this, and other namespaces hold a drawing tool's own notes.
            if (source.namespaceURI === SVG_NS && name !== 'style' && name !== 'metadata') removed?.add(name);
            return null;
        }
        const copy = doc.createElementNS(SVG_NS, source.localName);
        for (const attr of source.attributes) {
            if (!safeAttribute(attr.name, attr.value)) continue;
            if (attr.namespaceURI) {
                copy.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
            } else {
                copy.setAttribute(attr.name, attr.value);
            }
        }
        for (const child of source.childNodes) {
            if (child.nodeType === Node.ELEMENT_NODE) {
                const cleanChild = cleanCopy(child, doc, removed);
                if (cleanChild) copy.appendChild(cleanChild);
            } else if (child.nodeType === Node.TEXT_NODE && textElements.has(name)) {
                copy.appendChild(doc.createTextNode(child.textContent));
            }
        }
        return copy;
    }

    /**
     * Parse SVG text and return a clean <svg> element, or throw if it isn't SVG.
     * Shared with the editor through window.appCherub. `removed`, if given, is a Set that gets the names of elements left out.
     */
    function sanitizeSvg(text, removed) {
        const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
        const root = parsed.documentElement;
        if (root?.localName !== 'svg' || parsed.querySelector('parsererror')) {
            throw new Error('The file is not valid SVG');
        }
        applyStyleSheets(root);
        freeAnimatedLooks(root);
        return cleanCopy(root, document, removed);
    }

    // Components can load before the worker starts, so wait for it with an event, not a timer.
    function workerReady() {
        if (webui.worker) return Promise.resolve();
        return new Promise(resolve => {
            document.addEventListener('app-worker-ready', () => resolve(), { once: true });
        });
    }

    async function fetchFile(url, kind) {
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-cache' });
        if (!response.ok) throw new Error(`Could not load ${kind} ${url} (${response.status})`);
        return response;
    }

    /** Load a scene, its rig, and its SVG, and evaluate it into a frame table. */
    async function loadScene(sceneUrl) {
        const sceneHref = new URL(sceneUrl, location.href);
        const scene = await (await fetchFile(sceneHref, 'scene')).json();
        const rigHref = new URL(scene.rig, sceneHref);
        const rig = await (await fetchFile(rigHref, 'rig')).json();
        const svgHref = new URL(rig.svg, rigHref);
        const svg = sanitizeSvg(await (await fetchFile(svgHref, 'SVG')).text());
        return { scene, rig, svg };
    }

    /** An element's own transform attribute, as a DOMMatrix. */
    function ownMatrix(el) {
        const transform = el.transform?.baseVal.consolidate();
        return transform ? DOMMatrix.fromMatrix(transform.matrix) : new DOMMatrix();
    }

    /**
     * The static transform from the root <svg> to an element's parent: every ancestor's transform attribute, outermost first.
     * Rig pivots and animation are in root coordinates, so a part inside transformed groups needs this to convert.
     */
    function parentMatrix(el, root) {
        const chain = [];
        for (let node = el.parentElement; node && node !== root; node = node.parentElement) chain.unshift(node);
        return chain.reduce((matrix, node) => matrix.multiply(ownMatrix(node)), new DOMMatrix());
    }

    /** A part's swap drawings, with their own display setting to restore when shown. */
    function swapOptions(rigPart, svg) {
        const ids = rigPart && Array.isArray(rigPart.swaps) ? rigPart.swaps : [];
        if (!ids.length) return null;
        return ids.map(id => {
            const el = svg.querySelector(`[id="${CSS.escape(id)}"]`);
            // Artists often hide the alternates in their drawing tool, and the chosen one has to show anyway.
            const display = el?.getAttribute('display');
            return el ? { el, display: display === 'none' ? null : display } : null;
        });
    }

    function matrixText(m) {
        return `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map(v => +v.toFixed(4)).join(' ')})`;
    }

    function isIdentity(m) {
        return [m.a - 1, m.b, m.c, m.d - 1, m.e, m.f].every(v => Math.abs(v) < 1e-9);
    }

    /**
     * One cast member's own animation from a version 2 scene, as the version 1 scene that the evaluator poses a rig with.
     * With `rig`, only the tracks it can play: a drawing can lose a part after a scene that uses it was made.
     */
    function memberScene(scene, castId, rig) {
        const plays = track => {
            if (!rig) return true;
            const part = Object.hasOwn(rig.parts || {}, track.part) ? rig.parts[track.part] : null;
            return !!part && (track.property !== 'swap' || !!part.swaps?.length);
        };
        return {
            formatVersion: 1, fps: scene.fps, frameCount: scene.frameCount, holdFrames: scene.holdFrames || 1,
            tracks: (scene.tracks || []).filter(track => track.cast === castId && track.part && plays(track))
                .map(({ part, property, keys }) => ({ part, property, keys })),
        };
    }

    /**
     * Give a drawing's ids, and everything in it that refers to them, a prefix of its own. Drawings on one stage share the
     * page's ids, so two with a gradient called "shine" would otherwise both get the first one's colors.
     */
    function prefixIds(root, prefix) {
        for (const el of [root, ...root.querySelectorAll('*')]) {
            for (const attr of [...el.attributes]) {
                const name = attr.name.toLowerCase();
                let value = attr.value;
                if (name === 'id') value = prefix + value;
                else if (name === 'href' || name === 'xlink:href') value = value.trim().replace(/^#/, `#${prefix}`);
                else value = value.replace(/url\(\s*(['"]?)#/gi, `url($1#${prefix}`);
                if (value !== attr.value) attr.value = value;
            }
        }
    }

    /** Pose a rigged drawing for every frame: its frame table, and the elements the table moves. `root` holds the drawing. */
    async function buildActor(root, rig, scene) {
        const elements = {};
        const domParents = {};
        for (const id of Object.keys(rig.parts || {})) {
            const el = root.querySelector(`[id="${CSS.escape(id)}"]`);
            if (el) elements[id] = el;
        }
        // An element inside another part's element already moves with it, so the evaluator takes that back out.
        for (const [id, el] of Object.entries(elements)) {
            for (let node = el.parentElement; node && node !== root; node = node.parentElement) {
                if (node.id && elements[node.id]) {
                    domParents[id] = node.id;
                    break;
                }
            }
        }
        const table = JSON.parse(await webui.worker.evaluate_scene(JSON.stringify({ rig, scene, domParents })));
        const parts = table.parts
            .map((id, index) => ({ id, index, el: elements[id] }))
            .filter(part => part.el)
            .map(part => {
                const fromParent = parentMatrix(part.el, root);
                const nested = !isIdentity(fromParent);
                return {
                    ...part,
                    original: part.el.getAttribute('transform') || '',
                    opacity: parseFloat(part.el.getAttribute('opacity') || '1'),
                    swaps: swapOptions(rig.parts[part.id], root),
                    fromParent: nested ? fromParent : null,
                    toParent: nested ? fromParent.inverse() : null,
                };
            });
        return { table, parts, domParents };
    }

    /** Move an actor's parts to where its table has them at a frame. */
    function poseActor({ table, parts }, frame) {
        const values = table.values;
        const per = table.valuesPerPart || 7;
        const stride = table.parts.length * per;
        for (const part of parts) {
            const at = frame * stride + part.index * per;
            let animated = new DOMMatrix(values.slice(at, at + 6));
            // Inside transformed groups, move the root-space animation into the parent's own coordinates.
            if (part.toParent) animated = part.toParent.multiply(animated).multiply(part.fromParent);
            const matrix = matrixText(animated);
            const transform = part.original ? `${matrix} ${part.original}` : matrix;
            if (transform !== part.lastTransform) {
                part.lastTransform = transform;
                part.el.setAttribute('transform', transform);
            }
            const opacity = +(values[at + 6] * part.opacity).toFixed(3);
            if (opacity !== part.lastOpacity) {
                part.lastOpacity = opacity;
                part.el.setAttribute('opacity', opacity);
            }
            // Show only the chosen swap drawing.
            if (part.swaps) {
                const index = values[at + 7];
                if (index !== part.lastSwap) {
                    part.lastSwap = index;
                    part.swaps.forEach((option, i) => {
                        if (!option) return;
                        if (i === index) {
                            if (option.display === null) option.el.removeAttribute('display'); else option.el.setAttribute('display', option.display);
                        } else {
                            option.el.setAttribute('display', 'none');
                        }
                    });
                }
            }
        }
    }

    // Numbers in all of a scene's frame tables together, so a shared project can't use up the browser's memory.
    const MAX_STAGE_VALUES = 16_000_000;
    // What belongs to a drawing's own <svg> frame, and means nothing once it stands on a stage.
    const frameAttributes = new Set(['id', 'viewbox', 'width', 'height', 'x', 'y', 'preserveaspectratio', 'version', 'overflow']);

    /**
     * Put a version 2 scene's cast on a stage. `drawings` maps each drawing's id to its `svg` text and `rig`.
     * Resolves to the stage's <svg>, its table, the cast, and which camera it is seen through (-1 shows the whole stage).
     */
    async function buildStage(scene, drawings, cameraId, whole) {
        const table = JSON.parse(await webui.worker.evaluate_stage(JSON.stringify(scene)));
        const svg = document.createElementNS(SVG_NS, 'svg');
        const { width, height, background } = scene.stage;
        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        if (typeof background === 'string' && background && safeAttribute('fill', background)) {
            const back = document.createElementNS(SVG_NS, 'rect');
            Object.entries({ width, height, fill: background }).forEach(([name, value]) => { back.setAttribute(name, value); });
            svg.append(back);
        }
        const actors = [];
        let total = table.values.length;
        for (const [index, member] of (scene.cast || []).entries()) {
            const drawing = Object.hasOwn(drawings, member.drawing) ? drawings[member.drawing] : null;
            if (!drawing) throw new Error(`The scene uses a drawing that is missing: ${member.drawing}`);
            total += table.frameCount * Object.keys(drawing.rig.parts || {}).length * 8;
            if (total > MAX_STAGE_VALUES) throw new Error('The scene is too long for this many characters');
            const source = sanitizeSvg(drawing.svg);
            // The outer group places the member on the stage, and the inner one is the drawing, with its <svg>'s own looks.
            const place = document.createElementNS(SVG_NS, 'g');
            const root = document.createElementNS(SVG_NS, 'g');
            for (const attr of source.attributes) {
                if (!attr.namespaceURI && !frameAttributes.has(attr.name.toLowerCase())) root.setAttribute(attr.name, attr.value);
            }
            root.append(...source.childNodes);
            place.append(root);
            place.dataset.cast = member.id;
            svg.append(place);
            const actor = await buildActor(root, drawing.rig, memberScene(scene, member.id, drawing.rig));
            prefixIds(root, `c${index}-`);
            actors.push({ ...actor, place });
        }
        const camera = whole ? -1 : cameraId ? table.cameras.indexOf(cameraId) : Math.min(0, table.cameras.length - 1);
        if (cameraId && !whole && camera < 0) throw new Error(`The scene has no camera ${cameraId}`);
        return { svg, table, actors, camera, whole: `0 0 ${width} ${height}` };
    }

    /** Move a stage's cast and camera to where they are at a frame. */
    function poseStage({ svg, table, actors, camera, whole }, frame) {
        const per = table.valuesPerCast;
        const layers = actors.map((actor, index) => {
            const at = (frame * actors.length + index) * per;
            const [a, b, c, d, e, f, opacity, layer] = table.values.slice(at, at + per);
            actor.place.setAttribute('transform', matrixText({ a, b, c, d, e, f }));
            actor.place.setAttribute('opacity', +opacity.toFixed(3));
            return { place: actor.place, layer };
        });
        // Sorting keeps the cast list's order within a layer. Elements only move when the order really changes.
        const order = layers.sort((x, y) => x.layer - y.layer).map(entry => entry.place);
        const shown = [...svg.children].filter(el => order.includes(el));
        if (order.some((place, i) => place !== shown[i])) svg.append(...order);
        if (camera >= 0) {
            const at = (frame * table.cameras.length + camera) * 4;
            svg.setAttribute('viewBox', table.cameraValues.slice(at, at + 4).map(v => +v.toFixed(4)).join(' '));
        } else if (svg.getAttribute('viewBox') !== whole) {
            svg.setAttribute('viewBox', whole);
        }
    }

    /** Load a scene from a .cherub project file: the one with the given id, or the first. */
    async function loadProjectScene(player, url, sceneId) {
        const blob = await (await fetchFile(new URL(url, location.href), 'project')).blob();
        // Reading project files is a script of its own, which the framework loads for this attribute.
        if (!window.appCherub.readProjectFile) {
            player.setAttribute('preload', 'app:cherub-project');
            await customElements.whenDefined('app-cherub-project');
        }
        const { project, files } = await window.appCherub.readProjectFile(blob);
        const entry = sceneId ? project.scenes.find(scene => scene.id === sceneId) : project.scenes[0];
        if (!entry) throw new Error(sceneId ? `The project has no scene ${sceneId}` : 'The project has no scenes');
        const drawings = Object.fromEntries(project.drawings.map(({ id }) => [id, {
            svg: files.get(`drawings/${id}/drawing.svg`), rig: JSON.parse(files.get(`drawings/${id}/rig.json`)),
        }]));
        return { scene: JSON.parse(files.get(`scenes/${entry.id}.json`)), drawings };
    }

    // Shared with the editors.
    window.appCherub = window.appCherub || {};
    Object.assign(window.appCherub, { sanitizeSvg, workerReady, ownMatrix, parentMatrix, matrixText, isIdentity, memberScene });

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const icons = {
        pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
        play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    };

    webui.define("app-cherub-player", {
        attr: ['src', 'scene', 'camera', 'label', 'max-width'],
        flags: ['autoplay', 'no-controls'],
        watchVisibility: true,
        props: {
            /** The frame on screen, or -1 before a scene loads. */
            currentFrame: {
                get() { return this._frame; }
            },
            /** True while the animation is set to play. */
            playing: {
                get() { return this._playing; }
            },
            /** The <svg> on screen, for editors that draw over it or hit-test it. */
            svgElement: {
                get() { return this._stage.firstElementChild; }
            },
            /** The number of frames in the loaded scene, or 0. */
            frameCount: {
                get() { return this._table ? this._table.frameCount : 0; }
            },
            /** Where a loaded stage puts its cast on every frame, as Rust's evaluate_stage returns it, or null. */
            stageTable: {
                get() { return this._staged ? this._staged.table : null; }
            },
        },
        constructor() {
            const t = this;
            t._stage = t.template.querySelector('.stage');
            // Named with aria-labelledby, not aria-label, so the name reaches screen readers without a tooltip over the drawing.
            t._name = t.template.querySelector('#stage-name');
            t._toggle = t.template.querySelector('button');
            t._loadToken = 0;
            t._playing = false;
            t._frame = -1;
            t._actors = [];
            t._staged = null;
            t._table = null;
            t._raf = 0;
            t._tick = t._tick.bind(t);
            t._toggle.addEventListener('click', () => {
                if (t._playing) {
                    t.pause();
                } else {
                    t.play();
                }
            });
        },
        attrChanged(property, value) {
            const t = this;
            switch (property) {
                case 'src':
                    t._load(value);
                    break;
                case 'label':
                    t._name.innerText = value || 'Animation';
                    break;
                case 'maxWidth':
                    t.style.maxWidth = webui.pxIfNumber(value);
                    break;
                case 'visible':
                    t._updateRunning();
                    break;
                case 'noControls':
                    t._updateToggle();
                    break;
            }
        },
        connected() {
            const t = this;
            if (!t._name.innerText) t._name.innerText = t.getAttribute('label') || 'Animation';
        },
        disconnected() {
            this._stopLoop();
        },
        reconnected() {
            this._updateRunning();
        },
        /** Start playing. */
        play() {
            const t = this;
            t._playing = true;
            t.dispatchEvent(new CustomEvent('playchange'));
            t._startTime = null;
            t._updateToggle();
            t._updateRunning();
        },
        /** Stop playing and hold the current frame. */
        pause() {
            const t = this;
            const played = t._playing;
            t._playing = false;
            t._updateToggle();
            t._stopLoop();
            if (played) t.dispatchEvent(new CustomEvent('playchange'));
        },
        /** Show one frame, by number. */
        showFrame(frame) {
            const t = this;
            const table = t._table;
            if (!table) return;
            frame = ((Math.floor(frame) % table.frameCount) + table.frameCount) % table.frameCount;
            if (frame === t._frame) return;
            t._frame = frame;
            t._actors.forEach(actor => { poseActor(actor, frame); });
            if (t._staged) poseStage(t._staged, frame);
            t.dispatchEvent(new CustomEvent('framechange', { detail: { frame } }));
        },
        /**
         * Re-evaluate a changed scene for the same SVG and rig, keeping the drawing and the frame on screen.
         * Resolves to `{ ok, error }`. Editors call this after every change.
         */
        async updateScene(scene) {
            const t = this;
            if (!t._rigData) return { ok: false, error: 'No scene is loaded' };
            const token = ++t._loadToken;
            try {
                await workerReady();
                const json = await webui.worker.evaluate_scene(JSON.stringify({ rig: t._rigData, scene, domParents: t._domParents }));
                if (token !== t._loadToken) return { ok: false, error: 'Replaced by a newer scene' };
                const table = JSON.parse(json);
                const frame = Math.min(Math.max(t._frame, 0), table.frameCount - 1);
                t._table = table;
                t._actors[0].table = table;
                t._frame = -1;
                t.showFrame(frame);
                t._updateToggle();
                return { ok: true };
            } catch (ex) {
                return { ok: false, error: String(ex?.message || ex) };
            }
        },
        _updateToggle() {
            const t = this;
            t._toggle.innerHTML = t._playing ? icons.pause : icons.play;
            t._toggle.setAttribute('aria-label', t._playing ? 'Pause animation' : 'Play animation');
            t._toggle.hidden = !t._table || !!t.noControls;
        },
        _updateRunning() {
            const t = this;
            if (t._playing && t._table && t.visible && t.isConnected) {
                if (!t._raf) t._raf = requestAnimationFrame(t._tick);
            } else {
                t._stopLoop();
            }
        },
        _stopLoop() {
            const t = this;
            if (t._raf) cancelAnimationFrame(t._raf);
            t._raf = 0;
            t._startTime = null;
        },
        _tick(now) {
            const t = this;
            t._raf = 0;
            if (!t._playing || !t._table) return;
            if (t._startTime === null) {
                // Resume from the frame on screen rather than jumping back to the start.
                t._startTime = now - Math.max(t._frame, 0) * 1000 / t._table.fps;
            }
            t.showFrame((now - t._startTime) * t._table.fps / 1000);
            t._raf = requestAnimationFrame(t._tick);
        },
        _load(src) {
            const t = this;
            if (!src) {
                t._reset();
                t._stage.replaceChildren();
                return;
            }
            const isProject = /\.cherub$/i.test(new URL(src, location.href).pathname);
            t._present(() => isProject ? loadProjectScene(t, src, t.getAttribute('scene')) : loadScene(src), src);
        },
        /**
         * Play a scene from data in memory instead of from files, as the editor does.
         * `svg` is SVG text, and is sanitized like a loaded file. Returns a promise that settles when it's ready.
         */
        loadData({ svg, rig, scene }) {
            return this._present(async () => ({ scene, rig, svg: sanitizeSvg(svg) }), 'scene data');
        },
        /**
         * Play a version 2 scene from data in memory. `drawings` maps each drawing's id to its `svg` text and `rig`.
         * The `camera` attribute picks a camera by id, or it's the scene's first. `whole` shows the whole stage instead.
         * `camera` picks one here, over the attribute.
         * Resolves to `{ ok, error }`.
         */
        loadStage({ scene, drawings, whole, camera }) {
            return this._present(async () => ({ scene, drawings, whole, camera }), 'stage data');
        },
        /** See a loaded stage through one of its cameras, by id, or whole when there is no such camera. */
        showCamera(id) {
            const t = this;
            if (!t._staged) return;
            t._staged.camera = t._staged.table.cameras.indexOf(id);
            poseStage(t._staged, Math.max(t._frame, 0));
            t._fitStage();
        },
        /** Give the picture the shape of what it shows. */
        _fitStage() {
            const t = this;
            const viewBox = (t.svgElement?.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
            t._stage.style.aspectRatio = viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0 ? `${viewBox[2]} / ${viewBox[3]}` : '';
        },
        /**
         * Place the cast again after a change to where members stand or who is in front, without rebuilding the drawings.
         * The cast, the parts' keys, and the timing have to be the ones that loadStage had. Resolves to `{ ok, error }`.
         */
        async updateStage(scene) {
            const t = this;
            const staged = t._staged;
            if (!staged) return { ok: false, error: 'No stage is loaded' };
            const token = ++t._loadToken;
            try {
                const table = JSON.parse(await webui.worker.evaluate_stage(JSON.stringify(scene)));
                if (token !== t._loadToken) return { ok: false, error: 'Replaced by a newer scene' };
                const actors = table.cast.map(id => staged.actors.find(actor => actor.place.dataset.cast === id));
                if (actors.length !== staged.actors.length || !actors.every(Boolean) || table.frameCount !== staged.table.frameCount) {
                    return { ok: false, error: 'The scene needs loading again' };
                }
                const camera = staged.camera < 0 ? -1 : table.cameras.indexOf(staged.table.cameras[staged.camera]);
                Object.assign(staged, { table, actors, camera });
                t._actors = actors;
                t._table = table;
                poseStage(staged, Math.max(t._frame, 0));
                t._fitStage();
                return { ok: true };
            } catch (ex) {
                return { ok: false, error: String(ex?.message || ex) };
            }
        },
        _reset() {
            const t = this;
            t.pause();
            t._table = null;
            t._actors = [];
            t._staged = null;
            t._frame = -1;
            t._rigData = null;
            t._domParents = null;
            t.removeAttribute('error');
            t.removeAttribute('loaded');
            t._updateToggle();
            return ++t._loadToken;
        },
        async _present(getData, source) {
            const t = this;
            const token = t._reset();
            try {
                const data = await getData();
                await workerReady();
                if (token !== t._loadToken) return { ok: false, error: 'Replaced by a newer scene' };
                let svg = data.svg;
                let staged = null;
                let actors;
                if (data.drawings) {
                    staged = await buildStage(data.scene, data.drawings, data.camera || t.getAttribute('camera'), data.whole);
                    ({ svg, actors } = staged);
                } else {
                    actors = [await buildActor(svg, data.rig, data.scene)];
                }
                if (token !== t._loadToken) return { ok: false, error: 'Replaced by a newer scene' };
                const table = staged ? staged.table : actors[0].table;
                t._actors = actors;
                t._staged = staged;
                t._table = table;
                t._rigData = staged ? null : data.rig;
                t._domParents = staged ? null : actors[0].domParents;
                if (staged) poseStage(staged, 0);
                // The stage names the picture, so the drawing's own labels are dropped from this copy. The framework shows
                // a tooltip for any element with an aria-label or title, and browsers show SVG <title> elements as one, so
                // they would pop up over the drawing whenever the pointer is on it, such as while dragging a part.
                for (const el of [svg, ...svg.querySelectorAll('*')]) ['aria-label', 'aria-labelledby', 'title'].forEach(name => { el.removeAttribute(name); });
                svg.querySelectorAll('title').forEach(title => { title.remove(); });
                t._stage.replaceChildren(svg);
                t._fitStage();
                t.showFrame(0);
                t.setAttribute('loaded', '');
                t.dispatchEvent(new CustomEvent('loaded', { detail: { frameCount: table.frameCount, fps: table.fps } }));
                if (t.autoplay && !reducedMotion.matches) {
                    t.play();
                } else {
                    t._updateToggle();
                }
            } catch (ex) {
                if (token !== t._loadToken) return { ok: false, error: 'Replaced by a newer scene' };
                t.setAttribute('error', '');
                console.warn('app-cherub-player could not load', source, ex);
                return { ok: false, error: String(ex?.message || ex) };
            }
            return { ok: true };
        },
        shadowTemplate: `
<div class="stage" role="img" aria-labelledby="stage-name"></div>
<span id="stage-name" hidden></span>
<button type="button" hidden></button>
<style type="text/css">
:host {
display:block;
position:relative;
width:100%;
margin-inline:auto;
}
.stage {
width:100%;
aspect-ratio:1;
}
.stage > svg {
display:block;
width:100%;
height:100%;
}
button {
position:absolute;
right:0.25rem;
bottom:0.25rem;
width:2.25rem;
height:2.25rem;
padding:0.4rem;
border:none;
border-radius:50%;
background:color-mix(in srgb, var(--color-background, #333) 70%, transparent);
color:var(--color-background-offset, #fff);
cursor:pointer;
opacity:0.6;
}
button:hover, button:focus-visible {
opacity:1;
}
button:focus-visible {
outline:3px solid var(--color-active, #0b78ce);
outline-offset:2px;
}
button svg {
display:block;
width:100%;
height:100%;
fill:currentColor;
}
</style>
`
    });
}
