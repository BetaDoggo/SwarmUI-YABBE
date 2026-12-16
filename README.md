# Yet Another Bounding Box Extension

A generic bounding box extension where boxes are drawn in the generate tab. It uses swarm's prompt box formatting for the bounding boxes, so it's as close to native as you can get.

## Usage

Just click the boxes button in the generate tab, the rest is self explanatory. Hovering over the button shows a preview of the boxes. While drawing, ctrl+z and ctrl+d work as you would expect: ctrl+z undoes box changes (it's separate from the prompt box's own undo) and ctrl+d duplicates the selected box. They don't apply while you're typing in the box editor.

With the canvas focused, Page Up and Page Down select boxes. An empty object box is a draft. Add a description so SwarmUI can use it for generation.

![YABBE's boxes over a finished image, and its box editor](preview.png)

## Important Note

Swarm's current bounding box support does not fully cover everything supported by ideogram 4.6. This extension monkey patches support in on top of swarm's own format: for Ideogram, the boxes and the rest of the prompt are sent as Ideogram's JSON caption, with real text boxes and colors. Every other model gets the boxes in swarm's own format, with any text or color marks as words in the box's description.

Plain boxes are normal swarm tags, and work the same without this extension. Ideogram prompts made with it may not be compatible with vanilla swarm, though: there, Ideogram gets swarm's bare elements instead of the caption, `[text "..."]` and `[palette ...]` marks end up as words in the box descriptions, and a `background:` line stays plain prompt text.

"`background: your background text here`"
on its own line sets the background prompt. The rest of the non-bounding box text is part of high level description. This only happens for Ideogram, and only when the prompt has at least one box; otherwise the line is sent as plain prompt text.

## LLM Disclosure

yep

## License

MIT, see [LICENSE](LICENSE).
