// Yet Another Bounding Box Extension (YABBE): draws SwarmUI's <bbox[x1,y1,x2,y2]:description> prompt tags straight over the Generate tab's image.
// The prompt is the only store: drawing writes tags into it, and typing tags into it moves the boxes.

/** One box, in fractions of the image from its top left, and what goes in it. */
class YabbeBox {
    constructor(x1, y1, x2, y2) {
        this.x1 = x1;
        this.y1 = y1;
        this.x2 = x2;
        this.y2 = y2;
        /** object, character or text. Only MOSS Image tells them all apart; Ideogram has objects and text. */
        this.label = 'object';
        /** The words a text box writes. */
        this.text = '';
        /** #rrggbb colors, at most 5. */
        this.palette = [];
        this.caption = '';
        /** The tag it was read from, from YabbeTags.load, or null for a new box. */
        this.source = null;
        /** What native boxes took out of this box, from YabbeNative.strip, or null. */
        this.extra = null;
    }

    clone() {
        return Object.assign(new YabbeBox(), this, { palette: [...this.palette], extra: this.extra ? { ...this.extra } : null });
    }

    contains(x, y) {
        return x >= this.x1 && x <= this.x2 && y >= this.y1 && y <= this.y2;
    }

    /** Moves the box, as far as it can go without leaving the image. */
    shift(dx, dy) {
        dx = Math.max(-this.x1, Math.min(1 - this.x2, dx));
        dy = Math.max(-this.y1, Math.min(1 - this.y2, dy));
        this.x1 += dx;
        this.x2 += dx;
        this.y1 += dy;
        this.y2 += dy;
    }
}

/** Reads and writes the tags in the prompt. */
class YabbeTags {
    /** Where a JSON string that opens at `start` ends, or -1. */
    static stringEnd(text, start) {
        for (let i = start + 1; i < text.length; i++) {
            if (text[i] == '\\') {
                i++;
            }
            else if (text[i] == '"') {
                return i + 1;
            }
        }
        return -1;
    }

    /** The valid tags in a prompt, in order: [{start, end, box}]. Others are left alone. */
    static find(prompt) {
        let found = [];
        let pattern = /<bbox\[([^\]]*)\]:/gi;
        let match;
        while ((match = pattern.exec(prompt))) {
            let start = match.index, end = -1, depth = 0;
            for (let i = start; i < prompt.length; i++) {
                if (prompt[i] == '<') {
                    depth++;
                }
                else if (prompt[i] == '>' && --depth == 0) {
                    end = i + 1;
                    break;
                }
            }
            if (end == -1) {
                break;
            }
            pattern.lastIndex = end;
            let nums = match[1].split(',').map(v => {
                let coordinate = v.trim();
                return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(coordinate) ? Number(coordinate) : NaN;
            });
            if (nums.length != 4 || nums.some(v => !isFinite(v) || v < 0 || v > 1) || nums[0] >= nums[2] || nums[1] >= nums[3]) {
                continue;
            }
            let box = new YabbeBox(...nums);
            this.load(box, prompt.substring(start + match[0].length, end - 1), match[1], prompt.slice(start, end));
            found.push({ start: start, end: end, box: box });
        }
        return found;
    }

    /** Sets what a box says from a tag's description, and notes the tag, so that what isn't edited is written back as it was. */
    static load(box, description, coordinates = this.position(box), tag = `<bbox[${coordinates}]:${description}>`) {
        Object.assign(box, { label: 'object', text: '', palette: [], source: null });
        this.readMarks(description, box);
        box.source = { tag, coordinates, description, original: box.clone() };
    }

    /** The same marks as YabbeExtension.Marks reads on the server. */
    static readMarks(description, box) {
        let rest = description.trimStart();
        while (rest.startsWith('[')) {
            let low = rest.toLowerCase();
            if (low.startsWith('[object]')) {
                box.label = 'object';
                rest = rest.substring('[object]'.length);
            }
            else if (low.startsWith('[character]')) {
                box.label = 'character';
                rest = rest.substring('[character]'.length);
            }
            else if (low.startsWith('[text ')) {
                let after = rest.substring(6).trimStart();
                let quoteEnd = after.startsWith('"') ? this.stringEnd(after, 0) : -1;
                if (quoteEnd == -1) {
                    break;
                }
                let words;
                try {
                    words = JSON.parse(after.substring(0, quoteEnd));
                }
                catch {
                    break;
                }
                after = after.substring(quoteEnd).trimStart();
                if (!after.startsWith(']')) {
                    break;
                }
                box.label = 'text';
                box.text = words;
                rest = after.substring(1);
            }
            else if (low.startsWith('[palette ')) {
                let close = rest.indexOf(']');
                if (close == -1) {
                    break;
                }
                let colors = rest.substring(9, close).split(' ').filter(c => c);
                if (colors.some(c => !/^#[0-9a-f]{6}$/i.test(c))) {
                    break;
                }
                box.palette.push(...colors.map(c => c.toLowerCase()));
                rest = rest.substring(close + 1);
            }
            else {
                break;
            }
            rest = rest.trimStart();
        }
        box.caption = rest.trim();
    }

    /** A caption keeps whole prompt tags, such as <wildcard:animals>. Any other < or > is left out, as it would end the box's
     * own tag early or never end it. */
    static cleanCaption(text) {
        let open = [];
        let keep = new Set();
        for (let i = 0; i < text.length; i++) {
            if (text[i] == '<' && /[a-z]/i.test(text[i + 1] ?? '')) {
                open.push(i);
            }
            else if (text[i] == '>' && open.length > 0) {
                keep.add(open.pop());
                keep.add(i);
            }
        }
        return text.replace(/[<>]/g, (c, i) => keep.has(i) ? c : '').replace(/\s*\n\s*/g, ' ');
    }

    /** Three decimals by default, with extra digits only if rounding would collapse an axis. */
    static roundAxis(start, end) {
        let min = Math.max(0, start);
        let max = Math.min(1, end);
        for (let digits = 3; digits <= 12; digits++) {
            let roundedMin = Number(min.toFixed(digits));
            let roundedMax = Number(max.toFixed(digits));
            if (roundedMin < roundedMax) {
                return [roundedMin, roundedMax];
            }
        }
        return [min, max];
    }

    /** A box's coordinates as its tag has them: as they were in the prompt, or if it moved, rounded. */
    static position(box) {
        let source = box.source;
        if (source && ['x1', 'y1', 'x2', 'y2'].every(edge => box[edge] == source.original[edge])) {
            return source.coordinates;
        }
        let [x1, x2] = this.roundAxis(box.x1, box.x2);
        let [y1, y2] = this.roundAxis(box.y1, box.y2);
        return [x1, y1, x2, y2].join(',');
    }

    /** What a box's tag says after its coordinates: as it was in the prompt, or if edited its marks, then its caption. */
    static body(box) {
        let original = box.source?.original;
        if (original && box.label == original.label && box.text == original.text && box.caption == original.caption
            && box.palette.join(' ') == original.palette.join(' ')) {
            return box.source.description;
        }
        let marks = '';
        if (box.label == 'character') {
            marks += '[character] ';
        }
        else if (box.label == 'text') {
            marks += `[text ${JSON.stringify(box.text).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')}] `;
        }
        if (box.palette.length > 0) {
            marks += `[palette ${box.palette.join(' ')}] `;
        }
        return marks + this.cleanCaption(box.caption).trim();
    }

    /** A box's tag. Its coordinates and description each stay exactly as they were in the prompt unless they changed. */
    static write(box) {
        let source = box.source, position = this.position(box), body = this.body(box);
        return position == source?.coordinates && body == source.description ? source.tag : `<bbox[${position}]:${body}>`;
    }

    /** Reuses the spans of surviving boxes, in the requested order. Text between tags stays intact. */
    static apply(prompt, slots, boxes) {
        let existing = new Set(slots.map(slot => slot.box));
        let surviving = new Set(boxes);
        let retainedSlots = slots.filter(slot => surviving.has(slot.box));
        let replacements = new Map(), pending = [], next = 0;
        for (let box of boxes) {
            pending.push(this.write(box));
            if (existing.has(box)) {
                replacements.set(retainedSlots[next++], pending.join('\n'));
                pending = [];
            }
        }
        let out = '', at = 0;
        for (let slot of slots) {
            let replacement = replacements.get(slot);
            let segment = prompt.slice(at, slot.start);
            if (replacement === undefined && /\S$/.test(segment || out) && /^\S/.test(prompt[slot.end] ?? '')) {
                // An inline tag can be the only separator between two words.
                replacement = ' ';
            }
            out += segment + (replacement ?? '');
            at = slot.end;
        }
        out += prompt.slice(at);
        if (pending.length > 0) {
            out += (out && !out.endsWith('\n') ? '\n' : '') + pending.join('\n');
        }
        return out;
    }
}

/** Reads and writes the prompt's `background:` line, which YabbeExtension.WrapIdeogram sends as Ideogram's background. */
class YabbeBackground {
    /** The background lines' text, as [{line, start, end}]: where the line starts, and where its text starts and ends. A box on
     * the line ends the text. `slots` is from YabbeTags.find. */
    static find(prompt, slots) {
        let found = [];
        for (let match of prompt.matchAll(/^[ \t]*background:/gim)) {
            let start = match.index + match[0].length;
            if (slots.some(s => match.index > s.start && match.index < s.end)) {
                continue;
            }
            let newline = prompt.indexOf('\n', start);
            let end = newline == -1 ? prompt.length : newline;
            let box = slots.find(s => s.start >= start && s.start < end);
            found.push({ line: match.index, start: start, end: box ? box.start : end });
        }
        return found;
    }

    static read(prompt, slots) {
        return this.find(prompt, slots).map(f => prompt.substring(f.start, f.end).trim()).filter(t => t).join(' ');
    }

    /** The prompt with its background set to `text`, on one line, or taken out if it's empty. */
    static write(prompt, slots, text) {
        text = YabbeTags.cleanCaption(text).trim();
        let found = this.find(prompt, slots);
        if (found.length == 0) {
            if (!text) {
                return prompt;
            }
            // before the boxes, and before any part of the prompt that is only for a region, segment or stage
            let part = prompt.search(/<(region|object|segment|clear|extend|refiner|base|video|videoswap|pixeldecoder)[:>\[]/i);
            let at = Math.min(slots.length > 0 ? slots[0].start : prompt.length, part == -1 ? prompt.length : part);
            let before = prompt.substring(0, at).trimEnd(), after = prompt.substring(at);
            return `${before}${before ? '\n' : ''}background: ${text}${after ? '\n' : ''}${after}`;
        }
        for (let i = found.length - 1; i >= 0; i--) {
            let { line, start, end } = found[i];
            if (i == 0 && text) {
                prompt = `${prompt.substring(0, start)} ${text}${end < prompt.length && prompt[end] != '\n' ? ' ' : ''}${prompt.substring(end)}`;
            }
            else if (prompt[end] == '\n') {
                prompt = prompt.substring(0, line) + prompt.substring(end + 1);
            }
            else {
                let before = prompt.substring(0, line);
                prompt = end == prompt.length ? before.replace(/\n$/, '') : before + prompt.substring(end);
            }
        }
        return prompt;
    }
}

/** Turns boxes into plain SwarmUI boxes and back. What is taken out of a box is its `extra`: {full, first, caption, at}, the tag's
 * text before, the plain caption it became, and the box's caption and coordinates now, to know it again by. */
class YabbeNative {
    /** A box as a plain description. A text box's words stay in it, as they are part of what's in the box. The same as
     * YabbeExtension.Marks.Plain on the server. */
    static plain(box) {
        let caption = YabbeTags.cleanCaption(box.caption).trim();
        if (box.label != 'text' || !box.text) {
            return caption;
        }
        let words = `text "${box.text.replace(/[<>]/g, '').replace(/\s*\n\s*/g, ' ')}"`;
        return caption ? `${words}, ${caption}` : words;
    }

    /** Takes a box's kind, words and colors out, into its `extra`. */
    static strip(box) {
        let full = YabbeTags.body(box), plain = this.plain(box);
        if (full.trim() != plain) {
            YabbeTags.load(box, plain);
            box.extra = { full: full, first: plain };
        }
    }

    /** Puts back what strip took out, keeping any change made to the plain caption since. */
    static revert(box) {
        if (!box.extra) {
            return;
        }
        let { full, first } = box.extra, caption = box.caption;
        box.extra = null;
        YabbeTags.load(box, full);
        if (caption == first) {
            return;
        }
        let words = box.label == 'text' ? /^text "(.*?)"(?:, (.*))?$/.exec(caption) : null;
        if (words) {
            if (!first.startsWith(`text "${words[1]}"`)) {
                box.text = words[1];
            }
            caption = words[2] ?? '';
        }
        box.caption = caption;
    }

    /** A box's coordinates, always written the same way, to know its extra by. */
    static coords(box) {
        return [box.x1, box.y1, box.x2, box.y2].map(v => v.toFixed(3)).join(',');
    }

    /** Gives boxes just read from the prompt the extras they had. `old` is the boxes read before, and `own` is true if the
     * canvas wrote the prompt from them. `extras` is every extra known. */
    static attach(boxes, old, own, extras) {
        let key = b => `${this.coords(b)}:${b.caption}`;
        let changed = boxes.length == old.length ? boxes.filter((b, i) => key(b) != key(old[i])) : null;
        // typing in the prompt changes one box at a time, and only its words or its place
        let same = own || (changed && (changed.length == 0 || (changed.length == 1 && old.some((o, i) => boxes[i] == changed[0]
            && (o.caption == changed[0].caption || this.coords(o) == this.coords(changed[0]))))));
        let left = [...extras];
        for (let i = 0; i < boxes.length; i++) {
            let box = boxes[i];
            if (box.label != 'object' || box.palette.length > 0) {
                continue;
            }
            let extra = same ? old[i].extra : null;
            if (!extra) {
                let at = left.findIndex(e => e.caption == box.caption && e.at == this.coords(box));
                extra = at == -1 ? null : left[at];
            }
            if (extra) {
                left = left.filter(e => e != extra);
                box.extra = extra;
            }
        }
    }
}

/** Small stroke icons, drawn in the text color. */
const YabbeIcons = (() => {
    let svg = (body, size = 14) => `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    return {
        undo: svg('<path d="M5.5 3.5 2.5 6.5l3 3"/><path d="M2.5 6.5h7a4 4 0 0 1 0 8h-2"/>'),
        redo: svg('<path d="m10.5 3.5 3 3-3 3"/><path d="M13.5 6.5h-7a4 4 0 0 0 0 8h2"/>'),
        back: svg('<path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/>'),
        front: svg('<path d="M8 13.5v-8M4.5 9 8 5.5 11.5 9M3 2.5h10"/>'),
        copy: svg('<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3V2.5h-8v8H3"/>'),
        trash: svg('<path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 9h6.6l.7-9"/>'),
        object: svg('<rect x="2.5" y="2.5" width="11" height="11" rx="2"/>', 11),
        character: svg('<circle cx="8" cy="5" r="2.6"/><path d="M3 14c.6-3 2.6-4.5 5-4.5s4.4 1.5 5 4.5"/>', 11),
        text: svg('<path d="M3 4V2.5h10V4M8 2.5v11M6 13.5h4"/>', 11)
    };
})();

/** Black or white, whichever reads better on a #rrggbb color. */
function yabbeInk(hex) {
    let n = parseInt(hex.slice(1), 16);
    let [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(c => {
        c /= 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? '#111' : '#fff';
}

/** The overlay, its toolbar and the box editor. */
class YabbeCanvas {
    static Colors = ['#4f9dff', '#ff6b6b', '#2fcf7a', '#f6c343', '#c46cf0', '#26c6c6', '#ff9f43', '#8e9aff'];

    static Handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

    constructor() {
        this.promptBox = getRequiredElementById('alt_prompt_textbox');
        this.area = getRequiredElementById('current_image');
        /** Compat class ID to bounding box format ID, from the server. */
        this.formats = {};
        /** Whether the YABBE Native Boxes parameter is on, as last seen. */
        this.native = this.nativeInput()?.checked ?? false;
        /** Every extra native boxes took out, the latest first, also of boxes since removed, so that undo finds them. Kept in
         * the browser, as the prompt no longer has them. */
        this.extras = [];
        try {
            this.extras = JSON.parse(localStorage.getItem('yabbe_native_extras') || '[]');
        }
        catch (e) {
            console.log(`YABBE couldn't read its saved box settings: ${e}`);
        }
        this.editingBackground = false;
        /** True while the prompt being read is the one just written from `boxes`. */
        this.writing = false;
        this.active = false;
        this.boxes = [];
        this.slots = [];
        this.selected = -1;
        this.undoStack = [];
        this.redoStack = [];
        /** The last change that made or joined an undo step, {group, time}, so that the next of its group can join it. */
        this.lastChange = null;
        /** The prompt as the canvas last wrote it. Any other prompt was typed or set elsewhere. */
        this.ownPrompt = null;
        /** The pointer action under way, or null. */
        this.drag = null;
        /** The box under the pointer, outlined to show a click would pick it. */
        this.hovered = -1;
        this.frame = null;
        /** Everything the overlay's placement depends on, to place it again only when that changes. */
        this.placedKey = null;
        this.lastPrompt = null;
        this.build();
        this.readPrompt();
        this.promptBox.addEventListener('input', () => this.readPrompt());
        this.promptBox.addEventListener('change', () => this.readPrompt());
        document.addEventListener('keydown', e => this.onKey(e), true);
        // The parameter list is rebuilt now and then, so listen on the document, and in the capture phase, as SwarmUI's own
        // change events don't bubble.
        document.addEventListener('change', e => {
            if (e.target.id == 'input_yabbenativeboxes') {
                this.setNative(e.target.checked);
            }
        }, true);
        genericRequest('YabbeFormats', {}, data => {
            this.formats = data.formats;
            this.render();
        });
        let tick = () => {
            this.place();
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    build() {
        this.root = createDiv('yabbe_root', 'yabbe-root');
        this.stage = createDiv(null, 'yabbe-stage');
        this.stage.tabIndex = -1;
        this.stage.setAttribute('role', 'group');
        this.stage.setAttribute('aria-label', 'Bounding box canvas');
        this.canvas = createDiv(null, 'yabbe-canvas');
        this.canvasLabel = createDiv(null, 'yabbe-canvas-label');
        this.canvas.append(this.canvasLabel);
        this.boxLayer = createDiv(null, 'yabbe-boxes');
        this.draft = createDiv(null, 'yabbe-draft');
        this.guideX = createDiv(null, 'yabbe-guide yabbe-guide-x');
        this.guideY = createDiv(null, 'yabbe-guide yabbe-guide-y');
        this.stage.append(this.canvas, this.boxLayer, this.draft, this.guideX, this.guideY);
        this.stage.addEventListener('pointerdown', e => this.onPointerDown(e));
        this.stage.addEventListener('pointermove', e => this.onPointerMove(e));
        this.stage.addEventListener('pointerup', e => this.onPointerUp(e));
        this.stage.addEventListener('pointercancel', e => this.onPointerUp(e));
        this.stage.addEventListener('lostpointercapture', e => this.onPointerUp(e));
        this.stage.addEventListener('dblclick', e => {
            e.stopPropagation();
            if (this.active && this.selected >= 0) {
                (this.boxes[this.selected].label == 'text' ? this.wordsInput : this.captionInput).focus();
            }
        });
        this.stage.addEventListener('pointerleave', () => {
            if (!this.drag) {
                this.highlight(-1);
            }
        });

        this.toolbar = createDiv(null, 'yabbe-toolbar');
        this.toggleButton = this.button('yabbe-toggle', '', 'Draw bounding boxes over the image', () => this.setActive(!this.active));
        this.toggleButton.addEventListener('mouseenter', () => this.root.classList.add('yabbe-peek'));
        this.toggleButton.addEventListener('mouseleave', () => this.root.classList.remove('yabbe-peek'));
        this.undoButton = this.button('yabbe-tool yabbe-icon-button', YabbeIcons.undo, 'Undo (Ctrl+Z)', () => this.undo());
        this.redoButton = this.button('yabbe-tool yabbe-icon-button', YabbeIcons.redo, 'Redo (Ctrl+Shift+Z)', () => this.redo());
        this.clearButton = this.button('yabbe-tool', 'Clear', 'Remove every box from the prompt', () => this.change(() => {
            this.boxes = [];
            this.selected = -1;
        }));
        this.nativeButton = this.button('yabbe-tool', 'Native', 'Send plain SwarmUI boxes: takes the text, character and color settings out of the prompt, and puts them back when turned off', () => {
            let input = this.nativeInput();
            if (input) {
                input.checked = !input.checked;
                triggerChangeFor(input);
            }
        });
        this.status = createDiv(null, 'yabbe-status');
        this.toolbar.append(this.status, this.nativeButton, this.undoButton, this.redoButton, this.clearButton, this.toggleButton);
        this.hint = createDiv(null, 'yabbe-hint');
        this.list = createDiv(null, 'yabbe-list');
        this.list.setAttribute('role', 'group');
        this.list.setAttribute('aria-label', 'Boxes');
        this.corner = createDiv(null, 'yabbe-toolbar yabbe-corner');
        this.backgroundButton = this.button('yabbe-tool', 'Background', '', () => this.editBackground(!this.editingBackground));
        this.corner.append(this.backgroundButton);
        this.backgroundEditor = createDiv(null, 'yabbe-editor yabbe-background');
        this.backgroundEditor.innerHTML = '<textarea class="yabbe-caption" rows="3" placeholder="What\'s behind everything: the setting, walls, sky, ground"></textarea>';
        this.backgroundInput = this.backgroundEditor.querySelector('textarea');
        this.backgroundInput.addEventListener('input', () => this.setBackground(this.backgroundInput.value));
        this.backgroundInput.addEventListener('keydown', e => {
            if (e.key == 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.editBackground(false);
            }
        });

        this.editor = this.buildEditor();
        this.root.append(this.stage, this.toolbar, this.hint, this.list, this.corner, this.backgroundEditor);
        // outside the root, which clips to the image area, so it's never cut off
        document.body.append(this.root, this.editor);
    }

    button(cls, html, title, action) {
        let button = document.createElement('button');
        button.type = 'button';
        button.className = cls;
        button.innerHTML = html;
        button.title = title;
        button.addEventListener('click', e => {
            e.stopPropagation();
            action();
        });
        return button;
    }

    buildEditor() {
        let editor = createDiv(null, 'yabbe-editor');
        editor.innerHTML = `
            <div class="yabbe-editor-head">
                <span class="yabbe-editor-num"></span>
                <div class="yabbe-kinds" role="group" aria-label="Box type">
                    <button type="button" data-kind="object" title="Anything that isn't a character or text">${YabbeIcons.object}Object</button>
                    <button type="button" data-kind="character" title="A person, creature or mascot">${YabbeIcons.character}Character</button>
                    <button type="button" data-kind="text" title="Words written in the image">${YabbeIcons.text}Text</button>
                </div>
            </div>
            <textarea class="yabbe-words" rows="1" placeholder="Words to write, exactly. Shift+Enter for a new line" spellcheck="false"></textarea>
            <textarea class="yabbe-caption" rows="2" placeholder="What's in this box"></textarea>
            <div class="yabbe-warn"></div>
            <div class="yabbe-editor-foot">
                <span class="yabbe-palette-label">Colors</span>
                <div class="yabbe-palette" title="Colors for this box, up to 5. Click one to remove it."></div>
                <span class="yabbe-spacer"></span>
            </div>`;
        this.kinds = editor.querySelector('.yabbe-kinds');
        this.wordsInput = editor.querySelector('.yabbe-words');
        this.captionInput = editor.querySelector('.yabbe-caption');
        this.warn = editor.querySelector('.yabbe-warn');
        this.paletteLabel = editor.querySelector('.yabbe-palette-label');
        this.paletteRow = editor.querySelector('.yabbe-palette');
        this.numLabel = editor.querySelector('.yabbe-editor-num');
        editor.querySelector('.yabbe-editor-head').append(this.button('yabbe-close', '&times;', 'Close (Esc)', () => this.select(-1)));
        this.backButton = this.button('', YabbeIcons.back, 'Send back: earlier in the prompt, behind later boxes', () => this.reorder(-1));
        this.frontButton = this.button('', YabbeIcons.front, 'Bring forward: later in the prompt, in front of earlier boxes', () => this.reorder(1));
        editor.querySelector('.yabbe-editor-foot').append(this.backButton, this.frontButton,
            this.button('', YabbeIcons.copy, 'Duplicate (Ctrl+D)', () => this.duplicate()),
            this.button('yabbe-delete', YabbeIcons.trash, 'Delete (Del)', () => this.remove()));
        editor.addEventListener('pointerdown', e => e.stopPropagation());
        for (let kind of this.kinds.querySelectorAll('button')) {
            kind.addEventListener('click', () => this.edit(box => {
                box.label = kind.dataset.kind;
            }));
        }
        this.wordsInput.addEventListener('input', () => {
            this.autoGrow(this.wordsInput);
            this.edit(box => {
                box.text = this.wordsInput.value;
            }, `words ${this.selected}`);
        });
        this.captionInput.addEventListener('input', () => {
            this.autoGrow(this.captionInput);
            this.edit(box => {
                box.caption = this.captionInput.value;
            }, `caption ${this.selected}`);
        });
        for (let input of [this.wordsInput, this.captionInput]) {
            input.addEventListener('keydown', e => {
                if (e.key == 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.select(-1);
                }
            });
        }
        return editor;
    }

    /** The format the model reads boxes in, null if SwarmUI doesn't know it reads any. */
    format() {
        return this.formats[currentModelHelper.curCompatClass] ?? null;
    }

    isMoss() {
        return !this.native && this.format() == 'moss-image-layout';
    }

    isIdeogram() {
        return !this.native && this.format() == 'ideogram-4-caption';
    }

    /** The YABBE Native Boxes parameter's checkbox. */
    nativeInput() {
        return document.getElementById('input_yabbenativeboxes');
    }

    /** Rewrites the prompt's boxes as plain SwarmUI boxes, or puts back what that took out. */
    setNative(native) {
        if (native == this.native) {
            return;
        }
        if (this.drag) {
            this.onPointerUp({ type: 'pointercancel', pointerId: this.drag.pointerId });
        }
        this.readPrompt();
        this.native = native;
        if (native) {
            for (let box of this.boxes) {
                YabbeNative.strip(box);
            }
            YabbeNative.attach(this.boxes, this.boxes, true, this.extras);
            this.keepExtras();
        }
        else {
            for (let box of this.boxes) {
                YabbeNative.revert(box);
            }
        }
        this.writePrompt();
        // older prompts are in the other form
        this.undoStack = [];
        this.redoStack = [];
        this.lastChange = null;
        this.render(true);
    }

    /** Notes where each extra's box is now, and saves them all. */
    keepExtras() {
        let current = [];
        for (let box of this.boxes) {
            if (box.extra) {
                Object.assign(box.extra, { caption: box.caption, at: YabbeNative.coords(box) });
                current.push(box.extra);
            }
        }
        this.extras = [...current, ...this.extras.filter(e => !current.includes(e))].slice(0, 200);
        localStorage.setItem('yabbe_native_extras', JSON.stringify(this.extras));
    }

    colorOf(box, i) {
        return box.palette[0] || YabbeCanvas.Colors[i % YabbeCanvas.Colors.length];
    }

    // ---- the prompt ----

    readPrompt() {
        if (this.drag || this.promptBox.value == this.lastPrompt) {
            return;
        }
        this.lastPrompt = this.promptBox.value;
        if (this.lastPrompt != this.ownPrompt) {
            // typed or set elsewhere: undoing to an older prompt would throw that away
            this.undoStack = [];
            this.redoStack = [];
            this.lastChange = null;
            this.ownPrompt = null;
        }
        this.slots = YabbeTags.find(this.lastPrompt);
        let old = this.boxes;
        this.boxes = this.slots.map(s => s.box);
        if (this.native) {
            YabbeNative.attach(this.boxes, old, this.writing && old.length == this.boxes.length, this.extras);
            this.keepExtras();
        }
        if (this.selected >= this.boxes.length) {
            this.selected = -1;
        }
        this.render();
    }

    /** Writes the boxes to the prompt, or a given prompt that has the same boxes. */
    writePrompt(prompt = YabbeTags.apply(this.promptBox.value, this.slots, this.boxes)) {
        if (prompt == this.promptBox.value) {
            return;
        }
        this.promptBox.value = prompt;
        this.lastPrompt = null;
        this.ownPrompt = prompt;
        this.writing = true;
        triggerChangeFor(this.promptBox);
        this.writing = false;
    }

    /** Runs a change to the boxes and writes it to the prompt, as an undo step. */
    change(action, group = null, within = Infinity) {
        let before = this.promptBox.value;
        if (this.drag || before !== this.lastPrompt) {
            this.readPrompt();
            return;
        }
        action();
        this.writePrompt();
        this.commit(before, group, within);
        this.render();
    }

    /** Makes the step from `before` to the prompt now an undo step. A change of the same `group` as the one before it, within
     * `within` ms, joins that one's step instead: typing in one field of one box, or arrow presses close together. */
    commit(before, group = null, within = Infinity) {
        if (this.promptBox.value == before) {
            return;
        }
        let now = Date.now();
        if (!group || this.lastChange?.group != group || now - this.lastChange.time >= within) {
            this.undoStack.push(before);
            this.undoStack = this.undoStack.slice(-100);
            this.redoStack = [];
        }
        this.lastChange = { group: group, time: now };
    }

    /** Changes the selected box from the editor. */
    edit(action, group = null) {
        let box = this.boxes[this.selected];
        if (box) {
            this.change(() => action(box), group);
        }
    }

    restore(from, to) {
        if (this.drag || this.promptBox.value !== this.lastPrompt) {
            this.readPrompt();
            return;
        }
        if (from.length == 0) {
            return;
        }
        to.push(this.promptBox.value);
        this.promptBox.value = from.pop();
        this.lastPrompt = null;
        this.ownPrompt = this.promptBox.value;
        this.lastChange = null;
        // reads the prompt back through the change listener
        triggerChangeFor(this.promptBox);
    }

    undo() {
        this.restore(this.undoStack, this.redoStack);
    }

    redo() {
        this.restore(this.redoStack, this.undoStack);
    }

    // ---- actions ----

    /** Opens or closes the background's editor. */
    editBackground(open) {
        if (open == this.editingBackground) {
            return;
        }
        if (open) {
            this.select(-1);
        }
        this.editingBackground = open;
        this.lastChange = null;
        this.render();
        if (open) {
            this.backgroundInput.focus();
        }
        else {
            this.stage.focus({ preventScroll: true });
        }
    }

    /** Sets the background in the prompt. Typing in one go is one undo step. */
    setBackground(text) {
        let before = this.promptBox.value;
        if (this.drag || before != this.lastPrompt) {
            this.readPrompt();
            return;
        }
        this.writePrompt(YabbeBackground.write(before, this.slots, text));
        this.commit(before, 'background');
        this.render();
    }

    setActive(active) {
        this.active = active;
        this.editBackground(false);
        this.stage.tabIndex = active ? 0 : -1;
        if (!active) {
            if (this.stage.contains(document.activeElement) || this.editor.contains(document.activeElement)) {
                this.toggleButton.focus({ preventScroll: true });
            }
            this.select(-1);
        }
        this.root.classList.toggle('yabbe-active', active);
        if (active) {
            this.stage.focus({ preventScroll: true });
        }
        this.render();
    }

    select(i) {
        if (i != this.selected) {
            this.lastChange = null;
        }
        if (i < 0 && this.editor.contains(document.activeElement)) {
            this.stage.focus({ preventScroll: true });
        }
        this.selected = i;
        if (i >= 0) {
            this.editBackground(false);
        }
        this.render(true);
    }

    reorder(step) {
        let i = this.selected, j = i + step;
        if (i < 0 || j < 0 || j >= this.boxes.length) {
            return;
        }
        this.change(() => {
            [this.boxes[i], this.boxes[j]] = [this.boxes[j], this.boxes[i]];
            this.selected = j;
        });
    }

    duplicate() {
        let box = this.boxes[this.selected];
        if (!box) {
            return;
        }
        let copy = box.clone();
        copy.shift(0.03, 0.03);
        this.change(() => {
            this.boxes.splice(this.selected + 1, 0, copy);
            this.selected++;
        });
    }

    remove() {
        if (this.selected < 0) {
            return;
        }
        this.change(() => {
            this.boxes.splice(this.selected, 1);
            this.selected = -1;
        });
    }

    /** Moves the selected box by arrow keys. Presses close together are one undo step. */
    nudge(dx, dy) {
        let box = this.boxes[this.selected];
        this.change(() => box.shift(dx, dy), `nudge ${this.selected}`, 800);
    }

    onKey(e) {
        if (!this.active || this.drag || !this.root.classList.contains('yabbe-shown')
            || (!this.root.contains(e.target) && !this.editor.contains(e.target))) {
            return;
        }
        let typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]');
        let ctrl = e.ctrlKey || e.metaKey;
        if (e.key == 'Escape' && (!typing || this.editor.contains(e.target) || this.backgroundEditor.contains(e.target))) {
            e.preventDefault();
            e.stopPropagation();
            if (this.editingBackground) {
                this.editBackground(false);
            }
            else if (this.selected >= 0) {
                this.select(-1);
            }
            else {
                this.setActive(false);
            }
            return;
        }
        if (typing) {
            return;
        }
        let handled = true;
        if (ctrl && e.key.toLowerCase() == 'z') {
            e.shiftKey ? this.redo() : this.undo();
        }
        else if (ctrl && e.key.toLowerCase() == 'y') {
            this.redo();
        }
        else if (ctrl && e.key.toLowerCase() == 'd') {
            this.duplicate();
        }
        else if ((e.key == 'Delete' || e.key == 'Backspace') && this.selected >= 0) {
            this.remove();
        }
        else if (e.key.startsWith('Arrow') && this.selected >= 0) {
            let step = e.shiftKey ? 0.01 : 0.001;
            this.nudge(e.key == 'ArrowLeft' ? -step : e.key == 'ArrowRight' ? step : 0, e.key == 'ArrowUp' ? -step : e.key == 'ArrowDown' ? step : 0);
        }
        else if (e.target === this.stage && (e.key === 'PageUp' || e.key === 'PageDown') && this.boxes.length > 0) {
            let count = this.boxes.length;
            let next = e.key === 'PageDown' ? this.selected + 1 : (this.selected < 0 ? count - 1 : this.selected - 1);
            this.select((next + count) % count);
        }
        else {
            handled = false;
        }
        if (handled) {
            e.preventDefault();
            e.stopPropagation();
        }
    }

    // ---- pointer ----

    /** A pointer event's position in fractions of the frame. */
    point(e) {
        let r = this.stage.getBoundingClientRect();
        return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    }

    /** The box a click at (x, y) means: the smallest one there, so boxes inside a background box can be reached. */
    boxAt(x, y) {
        let best = -1, bestArea = Infinity;
        this.boxes.forEach((b, i) => {
            let area = (b.x2 - b.x1) * (b.y2 - b.y1);
            if (b.contains(x, y) && area < bestArea) {
                best = i;
                bestArea = area;
            }
        });
        return best;
    }

    /** The selected box moves under the pointer. Anywhere else a drag draws a new box, even over another box, and a click
     * selects the box there. With Ctrl held the boxes there are ignored: a drag always draws. */
    onPointerDown(e) {
        if (!this.active || this.drag || e.button != 0) {
            return;
        }
        e.preventDefault();
        this.readPrompt();
        this.editBackground(false);
        this.stage.focus({ preventScroll: true });
        this.stage.setPointerCapture(e.pointerId);
        let [x, y] = this.point(e);
        let over = e.ctrlKey || e.metaKey;
        let handle = e.target.dataset?.handle;
        let sel = this.boxes[this.selected];
        if (!over && sel && (handle || sel.contains(x, y))) {
            this.drag = { type: handle ? 'resize' : 'move', handle: handle, x: x, y: y, start: sel.clone(), moved: false };
        }
        else {
            this.drag = { type: 'draw', x: x, y: y, moved: false, under: over ? -1 : this.boxAt(x, y) };
        }
        this.drag.before = this.lastPrompt;
        this.drag.pointerId = e.pointerId;
        this.root.classList.add('yabbe-dragging');
    }

    /** Shows what a press would do: the box it would pick, and the cursor for moving, resizing or drawing. */
    hover(e) {
        let [x, y] = this.point(e);
        let over = e.ctrlKey || e.metaKey;
        // lets the crosshair show over the handles too
        this.root.classList.toggle('yabbe-over', over);
        let onSelected = !over && !!this.boxes[this.selected]?.contains(x, y);
        let under = over || onSelected ? -1 : this.boxAt(x, y);
        this.stage.style.cursor = !over && e.target.dataset?.handle ? '' : onSelected ? 'move' : under >= 0 ? 'pointer' : 'crosshair';
        this.highlight(under);
    }

    /** Outlines a box, here and in the list, or none for -1. */
    highlight(i) {
        if (i == this.hovered) {
            return;
        }
        this.hovered = i;
        for (let layer of [this.boxLayer, this.list]) {
            [...layer.children].forEach((elem, j) => elem.classList.toggle('yabbe-hovered', j == i));
        }
    }

    /** Snaps an edge to the frame, its middle or another box's edges within 6 pixels, unless Alt is held. */
    snap(value, axis, e, skip) {
        if (e.altKey) {
            return [value, null];
        }
        let size = axis == 'x' ? this.frame.width : this.frame.height;
        let best = null, bestDist = 6 / size;
        let consider = t => {
            let d = Math.abs(t - value);
            if (d < bestDist) {
                best = t;
                bestDist = d;
            }
        };
        [0, 0.5, 1].forEach(consider);
        this.boxes.forEach((b, i) => {
            if (i != skip) {
                (axis == 'x' ? [b.x1, b.x2] : [b.y1, b.y2]).forEach(consider);
            }
        });
        return best === null ? [value, null] : [best, best];
    }

    /** Snaps a span of the selected box that starts at `start`: whichever of its two edges is nearer something. Returns the
     * new start and the guide to show. */
    snapSpan(start, size, axis, e) {
        let [a, guideA] = this.snap(start, axis, e, this.selected);
        if (guideA !== null) {
            return [a, guideA];
        }
        let [b, guideB] = this.snap(start + size, axis, e, this.selected);
        return guideB !== null ? [b - size, guideB] : [start, null];
    }

    onPointerMove(e) {
        if (!this.drag) {
            if (this.active) {
                this.hover(e);
            }
            return;
        }
        let d = this.drag;
        if (e.pointerId !== d.pointerId) {
            return;
        }
        let [x, y] = this.point(e);
        x = Math.max(0, Math.min(1, x));
        y = Math.max(0, Math.min(1, y));
        if (!d.moved && Math.hypot((x - d.x) * this.frame.width, (y - d.y) * this.frame.height) < 3) {
            return;
        }
        if (!d.moved && d.type == 'draw' && this.selected >= 0) {
            this.select(-1);
        }
        d.moved = true;
        let gx = null, gy = null;
        if (d.type == 'draw') {
            [x, gx] = this.snap(x, 'x', e, -1);
            [y, gy] = this.snap(y, 'y', e, -1);
            if (e.shiftKey) {
                let side = Math.max(Math.abs(x - d.x) * this.frame.width, Math.abs(y - d.y) * this.frame.height);
                x = d.x + Math.sign(x - d.x || 1) * side / this.frame.width;
                y = d.y + Math.sign(y - d.y || 1) * side / this.frame.height;
                gx = gy = null;
            }
            d.rect = [Math.min(d.x, x), Math.min(d.y, y), Math.max(d.x, x), Math.max(d.y, y)].map(v => Math.max(0, Math.min(1, v)));
            this.showDraft(d.rect);
        }
        else if (d.type == 'move') {
            let s = d.start, w = s.x2 - s.x1, h = s.y2 - s.y1;
            let nx, ny;
            [nx, gx] = this.snapSpan(Math.max(0, Math.min(1 - w, s.x1 + x - d.x)), w, 'x', e);
            [ny, gy] = this.snapSpan(Math.max(0, Math.min(1 - h, s.y1 + y - d.y)), h, 'y', e);
            Object.assign(this.boxes[this.selected], { x1: nx, y1: ny, x2: nx + w, y2: ny + h });
        }
        else {
            let s = d.start, box = this.boxes[this.selected], hd = d.handle;
            let minW = 8 / this.frame.width, minH = 8 / this.frame.height;
            let r = { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 };
            if (hd.includes('w')) {
                [r.x1, gx] = this.snap(Math.min(s.x1 + x - d.x, s.x2 - minW), 'x', e, this.selected);
            }
            if (hd.includes('e')) {
                [r.x2, gx] = this.snap(Math.max(s.x2 + x - d.x, s.x1 + minW), 'x', e, this.selected);
            }
            if (hd.includes('n')) {
                [r.y1, gy] = this.snap(Math.min(s.y1 + y - d.y, s.y2 - minH), 'y', e, this.selected);
            }
            if (hd.includes('s')) {
                [r.y2, gy] = this.snap(Math.max(s.y2 + y - d.y, s.y1 + minH), 'y', e, this.selected);
            }
            for (let k of ['x1', 'y1', 'x2', 'y2']) {
                r[k] = Math.max(0, Math.min(1, r[k]));
            }
            Object.assign(box, r);
        }
        this.showGuides(gx, gy);
        if (d.type != 'draw') {
            this.render();
        }
    }

    onPointerUp(e) {
        let d = this.drag;
        if (!d || e.pointerId !== d.pointerId) {
            return;
        }
        this.drag = null;
        this.root.classList.remove('yabbe-dragging');
        this.showGuides(null, null);
        this.draft.style.display = 'none';
        if (e.type !== 'pointerup' || this.promptBox.value !== d.before) {
            this.lastPrompt = null;
            this.readPrompt();
            return;
        }
        if (d.type == 'draw') {
            let r = d.rect;
            if (d.moved && r && (r[2] - r[0]) * this.frame.width >= 8 && (r[3] - r[1]) * this.frame.height >= 8) {
                this.change(() => {
                    this.boxes.push(new YabbeBox(...r));
                    this.selected = this.boxes.length - 1;
                });
                this.captionInput.focus();
            }
            else if (!d.moved) {
                // a click: picks the box under it, or nothing
                this.select(d.under);
            }
            return;
        }
        if (d.moved) {
            this.writePrompt();
            this.commit(d.before);
        }
        this.readPrompt();
        this.render();
    }

    showDraft(r) {
        let s = this.draft.style;
        s.display = 'block';
        s.left = `${r[0] * 100}%`;
        s.top = `${r[1] * 100}%`;
        s.width = `${(r[2] - r[0]) * 100}%`;
        s.height = `${(r[3] - r[1]) * 100}%`;
        let px = Math.round((r[2] - r[0]) * this.targetSize()[0]), py = Math.round((r[3] - r[1]) * this.targetSize()[1]);
        this.draft.dataset.size = `${px} × ${py}`;
    }

    showGuides(gx, gy) {
        this.guideX.style.display = gx === null ? 'none' : 'block';
        this.guideX.style.left = `${gx * 100}%`;
        this.guideY.style.display = gy === null ? 'none' : 'block';
        this.guideY.style.top = `${gy * 100}%`;
    }

    // ---- drawing ----

    /** The size the next image will be, from the Width and Height parameters. */
    targetSize() {
        let w = parseInt(document.getElementById('input_width')?.value) || 1024;
        let h = parseInt(document.getElementById('input_height')?.value) || 1024;
        return [w, h];
    }

    /** The image being shown, if it has the shape being made, so the boxes can be drawn on it. */
    matchingImage() {
        let img = document.getElementById('current_image_img');
        let [tw, th] = this.targetSize();
        if (img && img.tagName == 'IMG' && img.naturalWidth > 0 && img.isConnected && Math.abs(img.naturalWidth / img.naturalHeight - tw / th) < 0.01) {
            return img;
        }
        return null;
    }

    /** Keeps the overlay over the image area. Drawing, the frame fills the area with the image behind it; peeking, it lies
     * over SwarmUI's own image, and is hidden if that image doesn't have the shape being made. */
    place() {
        let area = this.area.getBoundingClientRect();
        let shown = this.area.offsetParent !== null && area.width > 40 && area.height > 40 && !document.querySelector('.modal.show');
        this.root.classList.toggle('yabbe-shown', shown);
        if (!shown) {
            this.editor.classList.remove('yabbe-editor-shown');
            return;
        }
        let [tw, th] = this.targetSize();
        let img = this.matchingImage();
        // without an image of the shape being made, there's nothing to show the boxes on
        this.root.classList.toggle('yabbe-fits', !!img);
        let inner = { left: area.left + this.area.clientLeft, top: area.top + this.area.clientTop, width: this.area.clientWidth, height: this.area.clientHeight };
        let frame = null, backdrop = '';
        if (!this.active && img) {
            let r = img.getBoundingClientRect();
            let scale = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
            frame = { left: r.left, top: r.top, width: img.naturalWidth * scale, height: img.naturalHeight * scale };
        }
        else {
            // room for the toolbar above and the hint below
            let pad = 10, bar = this.active ? this.toolbar.offsetHeight + 8 : 0, foot = this.active ? this.hint.offsetHeight + 6 : 0;
            let side = this.active ? this.list.offsetWidth + pad : 0;
            let w = inner.width - pad * 2 - side, h = inner.height - bar - foot - pad * 2;
            let scale = Math.max(0.01, Math.min(w / tw, h / th));
            // in the middle of the area, or as near it as the list leaves room for
            let left = Math.min((inner.width - tw * scale) / 2, pad + w - tw * scale);
            frame = { left: inner.left + left, top: inner.top + bar + pad + (h - th * scale) / 2, width: tw * scale, height: th * scale };
            backdrop = img ? img.src : '';
        }
        let key = [inner.left, inner.top, inner.width, inner.height, frame.left, frame.top, frame.width, frame.height, backdrop, tw, th, this.active, currentModelHelper.curArch].join();
        if (key == this.placedKey) {
            return;
        }
        this.placedKey = key;
        this.frame = frame;
        Object.assign(this.root.style, { left: `${inner.left}px`, top: `${inner.top}px`, width: `${inner.width}px`, height: `${inner.height}px` });
        Object.assign(this.stage.style, { left: `${frame.left - inner.left}px`, top: `${frame.top - inner.top}px`, width: `${frame.width}px`, height: `${frame.height}px` });
        this.canvas.style.backgroundImage = backdrop ? `url("${backdrop.replaceAll('"', '%22')}")` : '';
        this.canvas.classList.toggle('yabbe-canvas-empty', !backdrop && !(!this.active && img));
        this.canvasLabel.textContent = `${tw} × ${th}`;
        this.render();
    }

    render(rebuildEditor = false) {
        if (!this.frame) {
            return;
        }
        let count = this.boxes.length;
        let format = this.format();
        let noFormat = "SwarmUI doesn't know this model reads boxes, so it gets SwarmUI's generic box format.";
        this.toggleButton.innerHTML = this.active ? '&#x2713; Done' : `<span class="yabbe-icon"></span>Boxes${count ? ` <b>${count}</b>` : ''}`;
        this.toggleButton.classList.toggle('yabbe-toggle-on', this.active);
        this.toggleButton.classList.toggle('yabbe-toggle-has', count > 0);
        this.toggleButton.classList.toggle('yabbe-toggle-warn', count > 0 && !format);
        this.toggleButton.title = count > 0 && !format ? noFormat
            : this.active ? 'Stop drawing (Esc)' : 'Draw bounding boxes over the image';
        this.undoButton.disabled = this.undoStack.length == 0;
        this.redoButton.disabled = this.redoStack.length == 0;
        this.clearButton.disabled = count == 0;
        let model = currentModelHelper.curArch ? (modelsHelpers.modelClasses[currentModelHelper.curArch]?.name ?? currentModelHelper.curArch) : 'No model';
        this.status.innerHTML = '';
        this.status.append(Object.assign(document.createElement('b'), { textContent: 'YABBE' }),
            ` ${count} box${count == 1 ? '' : 'es'} · ${this.targetSize().join(' × ')} · `,
            Object.assign(document.createElement('span'), { textContent: !format ? `${model} doesn't read boxes` : this.native ? `${model} · native boxes` : model, className: format ? '' : 'yabbe-warn-text' }));
        this.status.title = !format ? noFormat : `${model} reads the boxes.`;
        this.nativeButton.classList.toggle('yabbe-tool-on', this.native);
        this.hint.textContent = count == 0 ? 'Drag on the image to draw a box. Put the background first, then what stands in front of it.'
            : this.selected >= 0 ? 'Drag the box to move it · Ctrl+drag: draw on top of it · Arrows nudge · Del removes · Ctrl+D duplicates · Esc deselects'
            : 'Drag to draw · Click or use Page Up / Page Down to select · Ctrl: ignore other boxes · Shift: square · Alt: no snapping';
        this.root.classList.toggle('yabbe-has', count > 0);
        this.boxLayer.classList.toggle('yabbe-has-selection', this.selected >= 0 && this.active);
        while (this.boxLayer.children.length > count) {
            this.boxLayer.lastChild.remove();
        }
        while (this.boxLayer.children.length < count) {
            let elem = createDiv(null, 'yabbe-box');
            elem.innerHTML = `<div class="yabbe-chip"><span class="yabbe-num"></span><span class="yabbe-kind"></span><span class="yabbe-label"></span></div>`
                + YabbeCanvas.Handles.map(h => `<div class="yabbe-handle yabbe-handle-${h}" data-handle="${h}"></div>`).join('');
            this.boxLayer.append(elem);
        }
        this.renderList();
        this.boxes.forEach((box, i) => {
            let elem = this.boxLayer.children[i];
            let color = this.colorOf(box, i);
            elem.dataset.index = i;
            elem.classList.toggle('yabbe-selected', i == this.selected);
            elem.classList.toggle('yabbe-empty', !box.caption.trim() && !(box.label == 'text' && box.text));
            Object.assign(elem.style, { left: `${box.x1 * 100}%`, top: `${box.y1 * 100}%`, width: `${(box.x2 - box.x1) * 100}%`, height: `${(box.y2 - box.y1) * 100}%` });
            elem.style.setProperty('--yabbe-color', color);
            elem.style.setProperty('--yabbe-ink', yabbeInk(color));
            elem.querySelector('.yabbe-num').textContent = i + 1;
            this.renderHeading(elem, box);
        });
        this.renderBackground();
        this.renderEditor(rebuildEditor);
    }

    /** Whether the prompt is a JSON object, with boxes where its elements go, which YabbeExtension.WrapIdeogram leaves in shape. */
    isJson() {
        let prompt = this.promptBox.value;
        if (!prompt.trimStart().startsWith('{')) {
            return false;
        }
        let out = '', at = 0;
        for (let slot of this.slots) {
            out += prompt.substring(at, slot.start) + '{}';
            at = slot.end;
        }
        try {
            JSON.parse(out + prompt.substring(at));
            return true;
        }
        catch {
            return false;
        }
    }

    /** A box's kind and shortened description, on the box itself and in the list. */
    renderHeading(elem, box) {
        let kind = elem.querySelector('.yabbe-kind');
        if (kind.dataset.label != box.label) {
            kind.dataset.label = box.label;
            kind.innerHTML = box.label == 'object' ? '' : YabbeIcons[box.label];
        }
        let label = box.label == 'text' && box.text ? `\u201c${box.text.replaceAll('\n', ' ')}\u201d ${box.caption}` : box.caption;
        elem.querySelector('.yabbe-label').textContent = label.trim() || (box.palette.length ? 'Colors only' : 'Draft');
    }

    /** The list of every box, in prompt order, which reaches the ones under other boxes. */
    renderList() {
        while (this.list.children.length > this.boxes.length) {
            this.list.lastChild.remove();
        }
        while (this.list.children.length < this.boxes.length) {
            let i = this.list.children.length;
            let item = this.button('yabbe-list-item', '<span class="yabbe-num"></span><span class="yabbe-kind"></span><span class="yabbe-label"></span>', '', () => {
                this.select(i);
                // so that the keys work on the box
                this.stage.focus({ preventScroll: true });
            });
            item.addEventListener('mouseenter', () => this.highlight(i));
            item.addEventListener('mouseleave', () => this.highlight(-1));
            this.list.append(item);
        }
        this.boxes.forEach((box, i) => {
            let item = this.list.children[i], color = this.colorOf(box, i), selected = i == this.selected;
            let picked = selected && !item.classList.contains('yabbe-selected');
            item.classList.toggle('yabbe-selected', selected);
            item.classList.toggle('yabbe-empty', !box.caption.trim() && !(box.label == 'text' && box.text));
            item.setAttribute('aria-pressed', selected);
            item.style.setProperty('--yabbe-color', color);
            item.style.setProperty('--yabbe-ink', yabbeInk(color));
            item.querySelector('.yabbe-num').textContent = i + 1;
            this.renderHeading(item, box);
            item.title = item.querySelector('.yabbe-label').textContent;
            if (picked) {
                item.scrollIntoView({ block: 'nearest' });
            }
        });
    }

    renderBackground() {
        let background = YabbeBackground.read(this.promptBox.value, this.slots);
        // a line of text would break a prompt that is already JSON
        let json = this.isJson();
        this.backgroundButton.disabled = json;
        this.backgroundButton.classList.toggle('yabbe-tool-set', !!background);
        this.backgroundButton.title = json ? 'This prompt is JSON: set the background in it' : background ? `Background: ${background}` : 'Describe the background';
        this.backgroundEditor.classList.toggle('yabbe-editor-shown', this.active && this.editingBackground && !json);
        if (document.activeElement != this.backgroundInput) {
            this.backgroundInput.value = background;
        }
    }

    renderEditor(rebuild) {
        let box = this.boxes[this.selected];
        let show = this.active && box && !this.drag;
        this.editor.classList.toggle('yabbe-editor-shown', !!show);
        if (!show) {
            return;
        }
        let moss = this.isMoss(), ideogram = this.isIdeogram(), rich = moss || ideogram;
        this.numLabel.textContent = this.selected + 1;
        this.numLabel.style.background = this.colorOf(box, this.selected);
        this.numLabel.style.color = yabbeInk(this.colorOf(box, this.selected));
        this.kinds.style.display = rich ? '' : 'none';
        for (let kind of this.kinds.querySelectorAll('button')) {
            let selected = kind.dataset.kind === box.label;
            kind.classList.toggle('yabbe-kind-on', selected);
            kind.setAttribute('aria-pressed', selected);
            // Ideogram has no characters: the button stays only for a box that is one, to turn it into another kind
            kind.style.display = ideogram && kind.dataset.kind == 'character' && box.label != 'character' ? 'none' : '';
        }
        this.wordsInput.style.display = box.label == 'text' ? '' : 'none';
        this.captionInput.placeholder = box.label == 'text' ? 'How the words look: lettering, color, surface' : box.label == 'character' ? 'Who this is and how they look' : "What's in this box";
        if (rebuild || document.activeElement != this.wordsInput) {
            this.wordsInput.value = box.text;
        }
        if (rebuild || document.activeElement != this.captionInput) {
            this.captionInput.value = box.caption;
        }
        // after the editor is shown, so the heights are real
        this.autoGrow(this.wordsInput);
        this.autoGrow(this.captionInput);
        let warnings = [];
        let typed = this.captionInput.value;
        if (YabbeTags.cleanCaption(typed).replace(/[^<>]/g, '') != typed.replace(/[^<>]/g, '')) {
            warnings.push('A < or > that isn\'t part of a whole tag is left out of the prompt.');
        }
        if (box.label == 'text' && !box.text) {
            warnings.push('A text box needs the words to write.');
        }
        if (box.label === 'object' && !YabbeTags.cleanCaption(box.caption).trim() && box.palette.length === 0
            && !box.source?.description.trim()) {
            warnings.push('Add a description to use this draft box in generation.');
        }
        if (!rich && (box.label != 'object' || box.palette.length > 0)) {
            warnings.push(this.native ? 'Native boxes are on: this box is sent without its kind and colors.'
                : "This model can't read this box's text, character or color settings, so it gets them as words. Turn on Native to leave them out.");
        }
        if (ideogram && box.label == 'character') {
            warnings.push('Ideogram has no character boxes: make this an object.');
        }
        this.warn.textContent = warnings.join(' ');
        this.warn.style.display = warnings.length ? '' : 'none';
        this.paletteLabel.style.display = this.paletteRow.style.display = rich ? '' : 'none';
        this.renderPalette(box);
        this.backButton.disabled = this.selected == 0;
        this.frontButton.disabled = this.selected == this.boxes.length - 1;
        this.positionEditor(box);
    }

    renderPalette(box) {
        this.paletteRow.innerHTML = '';
        box.palette.forEach((color, i) => {
            let swatch = document.createElement('button');
            swatch.type = 'button';
            swatch.className = 'yabbe-swatch';
            swatch.style.background = color;
            swatch.title = `${color}: click to remove`;
            swatch.addEventListener('click', () => this.edit(b => b.palette.splice(i, 1)));
            this.paletteRow.append(swatch);
        });
        if (box.palette.length < 5) {
            let add = document.createElement('label');
            add.className = 'yabbe-swatch yabbe-swatch-add';
            add.title = 'Add a color';
            add.innerHTML = '+<input type="color">';
            let input = add.querySelector('input');
            input.value = box.palette.at(-1) || '#808080';
            input.addEventListener('change', () => this.edit(b => b.palette.push(input.value.toLowerCase())));
            this.paletteRow.append(add);
        }
    }

    autoGrow(input) {
        input.style.height = 'auto';
        input.style.height = `${Math.min(160, input.scrollHeight + 2)}px`;
    }

    /** Puts the editor where it covers neither the box nor the rest of the page: beside the box, then under or over it,
     * inside the image area and off the list if it fits there, else anywhere in the window. */
    positionEditor(box) {
        let w = this.editor.offsetWidth, h = this.editor.offsetHeight, gap = 10;
        let f = this.frame, root = this.root.getBoundingClientRect(), list = this.list.getBoundingClientRect();
        let area = { left: root.left, top: root.top, right: list.left, bottom: root.bottom };
        let b = { left: f.left + box.x1 * f.width, top: f.top + box.y1 * f.height, right: f.left + box.x2 * f.width, bottom: f.top + box.y2 * f.height };
        let candidates = [
            [b.right + gap, b.top], [b.left - w - gap, b.top],
            [b.left, b.bottom + gap], [b.left, b.top - h - gap]
        ];
        let fits = (r, [x, y]) => x >= r.left + 4 && y >= r.top + 4 && x + w <= r.right - 4 && y + h <= r.bottom - 4;
        let offList = ([x, y]) => x >= list.right || x + w <= list.left || y >= list.bottom || y + h <= list.top;
        let view = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
        let clampY = ([x, y], r) => [x, Math.max(r.top + 4, Math.min(r.bottom - h - 4, y))];
        // beside the box may slide up or down to fit; under and over it may slide sideways
        let place = candidates.map((c, i) => i < 2 ? clampY(c, area) : [Math.max(area.left + 4, Math.min(area.right - w - 4, c[0])), c[1]]).find(c => fits(area, c))
            ?? candidates.map(c => clampY(c, view)).find(c => fits(view, c) && offList(c))
            ?? candidates.map(c => clampY(c, view)).find(c => fits(view, c))
            ?? [Math.max(4, Math.min(view.right - w - 4, b.left)), Math.max(4, Math.min(view.bottom - h - 4, b.bottom + gap))];
        this.editor.style.left = `${place[0]}px`;
        this.editor.style.top = `${place[1]}px`;
    }
}

let yabbe = null;
sessionReadyCallbacks.push(() => {
    yabbe = new YabbeCanvas();
});
