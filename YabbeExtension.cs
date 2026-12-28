using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using FreneticUtilities.FreneticExtensions;
using FreneticUtilities.FreneticToolkit;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using SwarmUI.Accounts;
using SwarmUI.Builtin_ComfyUIBackend;
using SwarmUI.Core;
using SwarmUI.Text2Image;
using SwarmUI.Utils;
using SwarmUI.WebAPI;

namespace Yabbe;

/// <summary>Draws bounding boxes over the Generate tab's image. The page writes them into the prompt as SwarmUI's own
/// <c>&lt;bbox[x1,y1,x2,y2]:description&gt;</c> tags, which SwarmUI turns into each model's own format. For Ideogram 4 it
/// writes the model's JSON caption instead of SwarmUI's bare elements: the rest of the prompt as its high level description
/// and background, and the boxes as its elements, objects or text with optional palettes. For MOSS Image it writes the
/// model's layout prompt the same way, with characters too. <see cref="NativeBoxes"/> turns that off.</summary>
public class YabbeExtension : Extension
{
    /// <summary>First key of an Ideogram element, until <see cref="WrapLayouts"/> gathers them.</summary>
    const string ElementMarkerKey = "__ideogram_item__";

    /// <summary>First key of a MOSS Image item, until <see cref="WrapLayouts"/> gathers them.</summary>
    const string MossMarkerKey = "__moss_item__";

    /// <summary>Identifies elements inserted by this process, even in a prompt that contains other JSON.</summary>
    static readonly string MarkerValue = Guid.NewGuid().ToString("N");

    /// <summary>How each Ideogram element starts.</summary>
    static readonly string ElementMarker = $"{{\"{ElementMarkerKey}\":\"{MarkerValue}\"";

    /// <summary>How each MOSS Image item starts.</summary>
    static readonly string MossMarker = $"{{\"{MossMarkerKey}\":\"{MarkerValue}\"";

    /// <summary>A box whose description starts with a mark. Marks come first, so the first one is enough.</summary>
    static readonly Regex MarkedBox = new(@"^bbox\[[^\]]*\]:\s*\[(character\]|object\]|text\s|palette\s)", RegexOptions.IgnoreCase);

    /// <summary>The parameter group of <see cref="NativeBoxes"/>.</summary>
    public static T2IParamGroup Group;

    /// <summary>Whether to send plain SwarmUI boxes, in SwarmUI's own format for the model.</summary>
    public static T2IRegisteredParam<bool> NativeBoxes;

    /// <summary><see cref="NativeBoxes"/> for the workflow being generated on this thread, since a box format isn't told which
    /// workflow it's for. Set by <see cref="Prepare"/> at the start of every workflow.</summary>
    [ThreadStatic]
    static bool Native;

    /// <summary>The metadata key the caption Ideogram was sent is saved under.</summary>
    public const string CaptionMetaKey = "ideogram_caption";

    /// <summary>Ideogram 4 elements in its JSON caption's key order, y1,x1,y2,x2 on a 0 to 1000 grid, marked for
    /// <see cref="WrapLayouts"/>. Palettes are its uppercase hex colors, up to 5 an element.</summary>
    public static readonly T2IBoundingBoxFormat IdeogramCaption = T2IBoundingBoxFormat.Register(new() { ID = "ideogram-4-caption", Format = (box, prompt, width, height, index) =>
    {
        if (Native)
        {
            return T2IBoundingBoxFormat.Ideogram4.Format(box, prompt, width, height, index);
        }
        Marks marks = Marks.Parse(prompt);
        if (marks.Character)
        {
            throw new SwarmUserErrorException($"Ideogram has no character boxes, only objects and text. Make this an object box: {prompt}");
        }
        JObject item = new()
        {
            [ElementMarkerKey] = MarkerValue,
            ["type"] = marks.Text is null ? "obj" : "text",
            ["bbox"] = T2IBoundingBoxFormat.ToYxyx1000(box)
        };
        if (marks.Text is not null)
        {
            item["text"] = marks.Text;
        }
        item["desc"] = marks.Caption;
        if (marks.Palette.Count > 5)
        {
            throw new SwarmUserErrorException($"Ideogram takes at most 5 colors a box, not {marks.Palette.Count}, in: {prompt}");
        }
        if (marks.Palette.Count > 0)
        {
            item["color_palette"] = new JArray(marks.Palette.Select(c => c.ToUpperInvariant()));
        }
        return item;
    }});

    /// <summary>MOSS Image items with centered pixel y1,x1,y2,x2 boxes, marked for <see cref="WrapLayouts"/>.</summary>
    public static readonly T2IBoundingBoxFormat MossLayout = T2IBoundingBoxFormat.Register(new() { ID = "moss-image-layout", Format = (box, prompt, width, height, index) =>
    {
        if (Native)
        {
            return T2IBoundingBoxFormat.MossImage.Format(box, prompt, width, height, index);
        }
        Marks marks = Marks.Parse(prompt);
        JObject item = new()
        {
            [MossMarkerKey] = MarkerValue,
            ["label"] = marks.Text is not null ? "text" : marks.Character ? "character" : "object",
            ["caption"] = marks.Caption
        };
        if (marks.Text is not null)
        {
            item["text"] = marks.Text;
        }
        if (marks.Palette.Count > 0)
        {
            item["palette"] = new JArray(marks.Palette);
        }
        item["bbox"] = new JArray(T2IBoundingBoxFormat.ToCenteredPixel(box[1], height, false), T2IBoundingBoxFormat.ToCenteredPixel(box[0], width, false),
            T2IBoundingBoxFormat.ToCenteredPixel(box[3], height, true), T2IBoundingBoxFormat.ToCenteredPixel(box[2], width, true));
        return item;
    }});

    public override void OnPreInit()
    {
        ExtensionName = "Yet Another Bounding Box Extension";
        Description = "YABBE: draw bounding boxes for MOSS Image, Ideogram and other models that read them straight over the Generate tab's image.";
        License = "MIT";
        ScriptFiles.Add("Assets/yabbe.js");
        StyleSheetFiles.Add("Assets/yabbe.css");
    }

    public override void OnInit()
    {
        T2IModelClassSorter.CompatIdeogram4.BoundingBoxFormat = IdeogramCaption;
        T2IModelClassSorter.CompatMossImage.BoundingBoxFormat = MossLayout;
        Group = new("YABBE", Toggles: false, Open: false, OrderPriority: -2.1, Description: "Yet Another Bounding Box Extension: how the prompt's bounding boxes, its <bbox[...]> tags, are sent to the model.");
        NativeBoxes = T2IParamTypes.Register<bool>(new("YABBE Native Boxes", "Send the prompt's <bbox[...]> boxes as plain SwarmUI boxes, in SwarmUI's own format for the model.\nText, character and color settings are taken out of the boxes in the prompt. YABBE remembers them in this browser, and puts them back when you turn this off.",
            "false", IgnoreIf: "false", Group: Group, OrderPriority: -10
            ));
        API.RegisterAPICall(YabbeFormats, false, Permissions.FundamentalGenerateTabAccess);
        // Before anything else, so every prompt of this workflow is written the chosen way.
        WorkflowGenerator.AddStep(Prepare, -100);
        // After every stage has encoded its prompts.
        WorkflowGenerator.AddStep(WrapLayouts, 1000);
    }

    [API.APIDescription("The bounding box format of each model class that has one, by compat class ID.",
        "\"formats\": {\"moss-image\": \"moss-image-layout\", \"ideogram-4\": \"ideogram-4-caption\"}")]
    public static Task<JObject> YabbeFormats(Session session)
    {
        JObject formats = [];
        foreach (T2IModelCompatClass compat in T2IModelClassSorter.CompatClasses.Values)
        {
            if (compat.BoundingBoxFormat is not null)
            {
                formats[compat.ID] = compat.BoundingBoxFormat.ID;
            }
        }
        return Task.FromResult(new JObject { ["formats"] = formats });
    }

    /// <summary>Sets <see cref="Native"/> for this workflow, and with it on takes the marks out of the prompts' boxes.</summary>
    static void Prepare(WorkflowGenerator g)
    {
        Native = g.UserInput.Get(NativeBoxes, false);
        if (!Native)
        {
            return;
        }
        foreach (T2IRegisteredParam<string> param in new[] { T2IParamTypes.Prompt, T2IParamTypes.NegativePrompt })
        {
            string prompt = g.UserInput.Get(param, "");
            string plain = PlainBoxes(prompt);
            if (plain != prompt)
            {
                // Reuse Parameters reads this, so the marks aren't lost from the image's metadata.
                g.UserInput.ExtraMeta.TryAdd($"original_{param.Type.ID}", prompt);
                g.UserInput.Set(param, plain);
            }
        }
    }

    /// <summary>The prompt with the marks taken out of its boxes, which leaves plain SwarmUI boxes.</summary>
    public static string PlainBoxes(string prompt)
    {
        if (!prompt.Contains("<bbox[", StringComparison.OrdinalIgnoreCase))
        {
            return prompt;
        }
        return StringConversionHelper.QuickSimpleTagFiller(prompt, "<", ">", tag =>
        {
            string prefix = tag.BeforeAndAfter(':', out string description);
            if (!prefix.StartsWith("bbox[", StringComparison.OrdinalIgnoreCase))
            {
                return $"<{PlainBoxes(tag)}>";
            }
            return MarkedBox.IsMatch(tag) ? $"<{prefix}:{Marks.Parse(description).Plain()}>" : $"<{tag}>";
        }, false, 0);
    }

    /// <summary>Gathers the elements SwarmUI wrote into each encoded prompt into one Ideogram caption or MOSS Image layout, and
    /// saves Ideogram's captions in the image's metadata under <see cref="CaptionMetaKey"/>.</summary>
    static void WrapLayouts(WorkflowGenerator g)
    {
        List<string> captions = [];
        foreach (JProperty node in g.Workflow.Properties())
        {
            if (node.Value["inputs"] is not JObject inputs)
            {
                continue;
            }
            // Which node encodes a prompt depends on the model and prompt. The markers are only ever in formatted boxes.
            foreach (JProperty input in inputs.Properties())
            {
                if (input.Value is not JValue { Type: JTokenType.String, Value: string text })
                {
                    continue;
                }
                if (text.Contains(MossMarker, StringComparison.Ordinal))
                {
                    input.Value = WrapMoss(text);
                }
                else if (text.Contains(ElementMarker, StringComparison.Ordinal))
                {
                    string caption = WrapIdeogram(text);
                    input.Value = caption;
                    if (!captions.Contains(caption))
                    {
                        captions.Add(caption);
                    }
                }
            }
        }
        // one caption in most workflows; a negative prompt with boxes, or a refiner with another prompt, gives more
        if (captions.Count == 1)
        {
            g.UserInput.ExtraMeta[CaptionMetaKey] = captions[0];
        }
        else if (captions.Count > 1)
        {
            g.UserInput.ExtraMeta[CaptionMetaKey] = captions;
        }
    }

    /// <summary>The non-empty lines of <paramref name="text"/>, each with its runs of whitespace made one space.</summary>
    static List<string> Lines(string text) => [.. text.Split('\n').Select(line => Regex.Replace(line, @"\s+", " ").Trim()).Where(line => line.Length > 0)];

    /// <summary>Takes the elements that start with <paramref name="marker"/> out of <paramref name="text"/>, without their mark.
    /// Returns them, the text around them, and the whole text with only the marks gone.</summary>
    static (JArray Elements, string Remainder, string Unmarked) TakeElements(string text, string marker, string markerKey)
    {
        JArray elements = [];
        StringBuilder rest = new(), unmarked = new();
        int at = 0;
        while (true)
        {
            int start = text.IndexOf(marker, at, StringComparison.Ordinal);
            if (start == -1)
            {
                rest.Append(text.AsSpan(at));
                unmarked.Append(text.AsSpan(at));
                return (elements, rest.ToString(), unmarked.ToString());
            }
            rest.Append(text.AsSpan(at, start - at));
            unmarked.Append(text.AsSpan(at, start - at));
            int end = ObjectEnd(text, start);
            using JsonTextReader reader = new(new StringReader(text[start..end])) { DateParseHandling = DateParseHandling.None };
            JObject element = JObject.Load(reader);
            element.Remove(markerKey);
            elements.Add(element);
            unmarked.Append(element.ToString(Formatting.None));
            at = end;
        }
    }

    /// <summary>Converts marked boxes into MOSS Image's layout prompt, as MOSS-Image's <c>compile_prompt.py</c> writes it: the
    /// rest of the prompt is the summary caption.</summary>
    public static string WrapMoss(string text)
    {
        (JArray items, string rest, _) = TakeElements(text, MossMarker, MossMarkerKey);
        JObject layout = new()
        {
            ["summary"] = new JObject() { ["caption"] = string.Join("\n", Lines(rest)) },
            ["items"] = items,
            ["bbox_coord_space"] = "abs_centralized",
            ["bbox_format"] = "yxyx"
        };
        return layout.ToString(Formatting.None);
    }

    /// <summary>Converts marked boxes into an Ideogram caption, preserving the structure of an existing JSON object.</summary>
    public static string WrapIdeogram(string text)
    {
        (JArray elements, string rest, string candidate) = TakeElements(text, ElementMarker, ElementMarkerKey);
        if (text.TrimStart().StartsWith('{'))
        {
            try
            {
                using var parsed = System.Text.Json.JsonDocument.Parse(candidate);
                return candidate;
            }
            catch (System.Text.Json.JsonException)
            {
                // A regular prompt can start with a brace, too.
            }
        }
        List<string> lines = Lines(rest);
        static bool isBackground(string line) => line.StartsWith("background:", StringComparison.OrdinalIgnoreCase);
        string background = string.Join(" ", lines.Where(isBackground).Select(line => line["background:".Length..].Trim()));
        string description = string.Join(" ", lines.Where(line => !isBackground(line)));
        JObject caption = [];
        if (description.Length > 0)
        {
            caption["high_level_description"] = description;
        }
        caption["compositional_deconstruction"] = new JObject()
        {
            ["background"] = background,
            ["elements"] = elements
        };
        return caption.ToString(Formatting.None);
    }

    /// <summary>The index just past the JSON object that starts at <paramref name="start"/>.</summary>
    static int ObjectEnd(string text, int start)
    {
        int depth = 0;
        bool inString = false, escaped = false;
        for (int i = start; i < text.Length; i++)
        {
            char c = text[i];
            if (inString)
            {
                if (escaped)
                {
                    escaped = false;
                }
                else if (c == '\\')
                {
                    escaped = true;
                }
                else if (c == '"')
                {
                    inString = false;
                }
            }
            else if (c == '"')
            {
                inString = true;
            }
            else if (c == '{')
            {
                depth++;
            }
            else if (c == '}' && --depth == 0)
            {
                return i + 1;
            }
        }
        throw new SwarmReadableErrorException("YABBE: a box's element was cut off in the prompt.");
    }

    /// <summary>The index just past the JSON string whose opening quote is at <paramref name="start"/>, or -1.</summary>
    static int StringEnd(string text, int start)
    {
        for (int i = start + 1; i < text.Length; i++)
        {
            if (text[i] == '\\')
            {
                i++;
            }
            else if (text[i] == '"')
            {
                return i + 1;
            }
        }
        return -1;
    }

    /// <summary>The marks a box's description starts with: <c>[object]</c>, <c>[character]</c>, <c>[text "words"]</c> (a JSON string), and
    /// <c>[palette #rrggbb ...]</c>.</summary>
    public class Marks
    {
        /// <summary>The words a text box writes, or null for an object or character.</summary>
        public string Text;

        /// <summary>Whether the box is a character, which only MOSS Image tells from an object.</summary>
        public bool Character;

        /// <summary>Lowercase #rrggbb colors.</summary>
        public List<string> Palette = [];

        /// <summary>The description after the marks.</summary>
        public string Caption = "";

        /// <summary>Reads the marks at the start of a box's description.</summary>
        public static Marks Parse(string description)
        {
            Marks marks = new();
            string rest = description.TrimStart();
            while (rest.StartsWith('['))
            {
                if (rest.StartsWith("[object]", StringComparison.OrdinalIgnoreCase))
                {
                    marks.Text = null;
                    marks.Character = false;
                    rest = rest["[object]".Length..];
                }
                else if (rest.StartsWith("[character]", StringComparison.OrdinalIgnoreCase))
                {
                    marks.Text = null;
                    marks.Character = true;
                    rest = rest["[character]".Length..];
                }
                else if (rest.StartsWith("[text ", StringComparison.OrdinalIgnoreCase))
                {
                    rest = rest[6..].TrimStart();
                    int quoteEnd = rest.StartsWith('"') ? StringEnd(rest, 0) : -1;
                    if (quoteEnd == -1)
                    {
                        throw new SwarmUserErrorException($"A text box's words must be in double quotes, as [text \"OPEN\"], in: {description}");
                    }
                    string words = JsonConvert.DeserializeObject<string>(rest[..quoteEnd]);
                    rest = rest[quoteEnd..].TrimStart();
                    if (!rest.StartsWith(']'))
                    {
                        throw new SwarmUserErrorException($"A text box's [text \"...\"] mark isn't closed, in: {description}");
                    }
                    if (string.IsNullOrEmpty(words))
                    {
                        throw new SwarmUserErrorException($"A text box needs the words to write, in: {description}");
                    }
                    marks.Text = words;
                    marks.Character = false;
                    rest = rest[1..];
                }
                else if (rest.StartsWith("[palette ", StringComparison.OrdinalIgnoreCase))
                {
                    int close = rest.IndexOf(']');
                    if (close == -1)
                    {
                        throw new SwarmUserErrorException($"A box's [palette ...] mark isn't closed, in: {description}");
                    }
                    foreach (string color in rest[9..close].Split(' ', StringSplitOptions.RemoveEmptyEntries))
                    {
                        if (!Regex.IsMatch(color, "^#[0-9a-fA-F]{6}$"))
                        {
                            throw new SwarmUserErrorException($"A box's palette colors must be like #c0392b, not '{color}', in: {description}");
                        }
                        marks.Palette.Add(color.ToLowerInvariant());
                    }
                    rest = rest[(close + 1)..];
                }
                else
                {
                    break;
                }
                rest = rest.TrimStart();
            }
            marks.Caption = rest.Trim();
            return marks;
        }

        /// <summary>A plain description of the box. A text box's words stay in it, as they are part of what's in the box. The same
        /// as YabbeNative.plain on the page.</summary>
        public string Plain()
        {
            if (Text is null)
            {
                return Caption;
            }
            string words = $"text \"{Regex.Replace(Regex.Replace(Text, "[<>]", ""), @"\s*\n\s*", " ")}\"";
            return Caption.Length > 0 ? $"{words}, {Caption}" : words;
        }
    }
}
