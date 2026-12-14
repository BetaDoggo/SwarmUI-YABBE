# Yet Another Bounding Box Extension

A generic bounding box extension where boxes are drawn in the generate tab. It uses swarm's prompt box formatting for the bounding boxes, so it's as close to native as you can get.


## Usage

Just click the boxes button in the generate tab, the rest is self explanatory. Hovering over the button shows a preview of the boxes. ctrl+z and ctrl+d work as you would expect.

![YABBE's boxes over a finished image, and its box editor](preview.png)

## Important Note

Swarm's current bounding box support does not fully cover everything supported by ideogram 4.6. This extension monkey patches support in on top of swarm's own format, so bounding boxes created using this extension may not be compatible with vanilla swarm (for ideogram at least).

"`background: your background text here`"
on its own line sets the background prompt. The rest of the non-bounding box text is part of high level description.

## LLM Disclosure

yep

## License

MIT, see [LICENSE](LICENSE).
