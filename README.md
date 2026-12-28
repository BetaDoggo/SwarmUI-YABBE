# Yet Another Bounding Box Extension

A generic bounding box extension where boxes are drawn in the generate tab. It uses swarm's prompt box formatting for the bounding boxes, so it's as close to native as you can get.

## Usage

Just click the boxes button in the generate tab, the rest is self explanatory. Hovering over the button shows a preview of the boxes, if the current image matches the resolution you have set. While drawing, ctrl+z and ctrl+d work as you would expect: ctrl+z undoes box changes (it's separate from the prompt box's own undo) and ctrl+d duplicates the selected box. They don't apply while you're typing in the box editor.

With the canvas focused, Page Up and Page Down select boxes. An empty object box is a draft. Add a description so SwarmUI can use it for generation.

Hold ctrl to ignore the boxes that are already there, so dragging always draws a new box, even on top of the selected one.

The list on the right shows every box. Click one to select it, even if it's underneath another box.

The background button in the bottom right corner edits the prompt's `background:` line, see below.

Wildcards and other prompt tags work inside a box's description, for example `<wildcard:animals>`.

![YABBE's boxes over a finished image, and its box editor](preview.png)

## Important Note

Swarm's current bounding box support does not fully cover everything supported by ideogram 4.6 and MOSS Image. This extension monkey patches support in on top of swarm's own format: for Ideogram, the boxes and the rest of the prompt are sent as Ideogram's JSON caption, with real text boxes and colors, and for MOSS Image as its JSON layout prompt, with character boxes too. The text, character and color settings only show for these two models. Every other model gets the boxes in swarm's own format, with any text, character or color marks as words in the box's description.

Plain boxes are normal swarm tags, and work the same without this extension. Ideogram and MOSS Image prompts made with it may not be compatible with vanilla swarm, though: there, they get swarm's bare elements instead of the full JSON, `[text "..."]`, `[character]` and `[palette ...]` marks end up as words in the box descriptions, and a `background:` line stays plain prompt text.

"`background: your background text here`"
on its own line sets the background prompt. The rest of the non-bounding box text is part of high level description. This only happens for Ideogram, and only when the prompt has at least one box; otherwise the line is sent as plain prompt text. MOSS Image has no background field, so there it's part of the summary.

## Native Boxes

The native button (or the YABBE Native Boxes parameter) switches to plain swarm boxes, in swarm's own format for every model. It takes the text, character and color settings out of the boxes in the prompt and puts them back when you turn it off, even if you moved or edited the boxes in the meantime. A text box's words stay in its description. The settings are remembered in your browser, for the latest 200 boxes.

## LLM Disclosure

yep

## License

MIT, see [LICENSE](LICENSE).
