using System.Text;
using System.Text.RegularExpressions;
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
/// and background, and the boxes as its elements, objects or text with optional palettes.</summary>
public class YabbeExtension : Extension
{
    /// <summary>First key of each Ideogram element SwarmUI writes into the prompt, until <see cref="WrapCaptions"/> gathers them.</summary>
    const string ElementMarker = "{\"__ideogram_item__\":";

    /// <summary>The metadata key the caption Ideogram was sent is saved under.</summary>
    public const string CaptionMetaKey = "ideogram_caption";

    /// <summary>A box whose description starts with a mark, which only Ideogram's caption has a place for. Marks come first,
    /// so the first one is enough.</summary>
    static readonly Regex MarkedBox = new(@"<bbox\[[^\]]*\]:\s*\[(object\]|text\s|palette\s)", RegexOptions.IgnoreCase);

    /// <summary>Ideogram 4 elements in its JSON caption's key order, y1,x1,y2,x2 on a 0 to 1000 grid, marked for
    /// <see cref="WrapCaptions"/>. Palettes are its uppercase hex colors, up to 5 an element.</summary>
    public static T2IBoundingBoxFormat IdeogramCaption = T2IBoundingBoxFormat.Register(new() { ID = "ideogram-4-caption", Format = (box, prompt, width, height, index) =>
    {
        Marks marks = Marks.Parse(prompt);
        JObject item = new()
        {
            ["__ideogram_item__"] = 1,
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
        API.RegisterAPICall(YabbeFormats, false, Permissions.FundamentalGenerateTabAccess);
        WorkflowGenerator.AddStep(RefuseMarks, -100);
        // After every stage has encoded its prompts.
        WorkflowGenerator.AddStep(WrapCaptions, 1000);
    }

    [API.APIDescription("The bounding box format of each model class that has one, by compat class ID.",
        "\"formats\": {\"moss-image\": \"moss-image\", \"ideogram-4\": \"ideogram-4-caption\"}")]
    public static async Task<JObject> YabbeFormats(Session session)
    {
        JObject formats = [];
        foreach (T2IModelCompatClass compat in T2IModelClassSorter.CompatClasses.Values)
        {
            if (compat.BoundingBoxFormat is not null)
            {
                formats[compat.ID] = compat.BoundingBoxFormat.ID;
            }
        }
        return new() { ["formats"] = formats };
    }

    /// <summary>Refuses text boxes, palettes and <c>[object]</c> marks on a model other than Ideogram, which would read them
    /// as words. Boxes on an Ideogram edit pass: its documented instruction caption has none, but neither Ideogram's
    /// pipeline nor ComfyUI refuses a box caption with references.</summary>
    static void RefuseMarks(WorkflowGenerator g)
    {
        string prompts = $"{g.UserInput.Get(T2IParamTypes.Prompt, "")}\n{g.UserInput.Get(T2IParamTypes.NegativePrompt, "")}";
        if (!MarkedBox.IsMatch(prompts))
        {
            return;
        }
        foreach (T2IModel model in new[] { g.UserInput.Get(T2IParamTypes.Model), g.UserInput.Get(T2IParamTypes.RefinerModel, null) })
        {
            if (model is not null && model.ModelClass?.CompatClass?.BoundingBoxFormat != IdeogramCaption)
            {
                throw new SwarmUserErrorException($"Text boxes, box colors and [object] marks only work with Ideogram, not {model.ModelClass?.Name ?? model.Name}. Make them plain boxes, or use an Ideogram model.");
            }
        }
    }

    /// <summary>Gathers the Ideogram elements SwarmUI wrote into each encoded prompt into one caption, and saves the captions
    /// in the image's metadata under <see cref="CaptionMetaKey"/>.</summary>
    static void WrapCaptions(WorkflowGenerator g)
    {
        List<string> captions = [];
        foreach (JProperty node in g.Workflow.Properties())
        {
            if (node.Value["inputs"] is not JObject inputs)
            {
                continue;
            }
            foreach (JProperty input in inputs.Properties())
            {
                if (input.Value.Type == JTokenType.String && input.Value.Value<string>() is string text && text.Contains(ElementMarker))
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

    /// <summary>The marked elements in <paramref name="text"/>, without the mark, and the text around them.</summary>
    static (JArray Elements, string Remainder) Elements(string text)
    {
        JArray elements = [];
        StringBuilder rest = new();
        int at = 0;
        while (true)
        {
            int start = text.IndexOf(ElementMarker, at, StringComparison.Ordinal);
            if (start == -1)
            {
                rest.Append(text[at..]);
                break;
            }
            rest.Append(text[at..start]);
            int end = ObjectEnd(text, start);
            JObject element = JObject.Parse(text[start..end]);
            element.Remove("__ideogram_item__");
            elements.Add(element);
            at = end;
        }
        return (elements, rest.ToString());
    }

    /// <summary>Ideogram's JSON caption for text with marked elements in it: a line of it that starts <c>background:</c> is
    /// the background, its other words the high level description. A prompt that is a JSON caption already, its elements
    /// written as boxes, keeps its own shape: only the marks come out.</summary>
    public static string WrapIdeogram(string text)
    {
        (JArray elements, string rest) = Elements(text);
        if (rest.TrimStart().StartsWith('{'))
        {
            StringBuilder own = new();
            int at = 0, i = 0;
            while (text.IndexOf(ElementMarker, at, StringComparison.Ordinal) is int start && start != -1)
            {
                own.Append(text[at..start]).Append(elements[i++].ToString(Formatting.None));
                at = ObjectEnd(text, start);
            }
            return own.Append(text[at..]).ToString();
        }
        List<string> lines = [.. rest.Split('\n').Select(line => Regex.Replace(line, @"\s+", " ").Trim()).Where(line => line.Length > 0)];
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

    /// <summary>The marks a box's description starts with: <c>[object]</c>, <c>[text "words"]</c> (a JSON string), and
    /// <c>[palette #rrggbb ...]</c>.</summary>
    public class Marks
    {
        /// <summary>The words a text box writes, or null for an object.</summary>
        public string Text;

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
                    rest = rest["[object]".Length..];
                }
                else if (rest.StartsWith("[text ", StringComparison.OrdinalIgnoreCase))
                {
                    rest = rest[6..].TrimStart();
                    int quoteEnd = rest.StartsWith('"') ? StringEnd(rest, 0) : -1;
                    if (quoteEnd == -1)
                    {
                        throw new SwarmUserErrorException($"A text box's words must be in double quotes, as [text \"OPEN\"], in: {description}");
                    }
                    string words = JToken.Parse(rest[..quoteEnd]).Value<string>();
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
    }
}
