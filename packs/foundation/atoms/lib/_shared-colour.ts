/** A colour that may come from data: whether a value is one, before it is written into a style. */

/** The colours CSS has a word for: the named ones and the system ones. */
const COLOUR_WORDS: ReadonlySet<string> = new Set(
  (
    'transparent currentcolor aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown ' +
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
    'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue ' +
    'darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite ' +
    'forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory ' +
    'khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen ' +
    'lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime ' +
    'limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive ' +
    'olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum ' +
    'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
    'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke ' +
    'yellow yellowgreen canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder field fieldtext ' +
    'highlight highlighttext selecteditem selecteditemtext mark marktext graytext accentcolor accentcolortext'
  ).split(' ')
)

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/
const NUMBER = '(?:none|[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[-+]?\\d+)?(?:%|deg|grad|rad|turn)?)'
const CHANNELS = new RegExp(`^(?:(?:rgb|hsl)a?|hwb|(?:ok)?l(?:ab|ch))\\(\\s*${NUMBER}(?:(?:\\s*,\\s*|\\s+)${NUMBER}){2}(?:\\s*[,/]\\s*${NUMBER})?\\s*\\)$`)
const COLOR_SPACE = new RegExp(`^color\\(\\s*[a-z][a-z0-9-]*(?:\\s+${NUMBER}){3}(?:\\s*/\\s*${NUMBER})?\\s*\\)$`)
/** A colour function that computes: from another colour, or with a theme's token in it. */
const COMPUTED = /^(?:(?:rgb|hsl)a?|hwb|(?:ok)?l(?:ab|ch)|color)\((?=\s*from\s|.*\bvar\()[\w\s#%.,/+*()-]+\)$/
const CALLS = /^(?:(?:rgb|hsl)a?|hwb|(?:ok)?l(?:ab|ch)|color|color-mix|var|calc|min|max|clamp)$/

/** The arguments of a call, split at its own commas; undefined when its brackets do not close at the end. */
function argumentsOf(call: string): string[] | undefined {
  const args: string[] = []
  let depth = 0
  let start = call.indexOf('(') + 1
  for (let i = start - 1; i < call.length; i++) {
    const c = call[i]
    if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i === call.length - 1 ? [...args, call.slice(start, i).trim()] : undefined
    else if (c === ',' && depth === 1) {
      args.push(call.slice(start, i).trim())
      start = i + 1
    }
  }
  return undefined
}

/**
 * Whether a value is one CSS colour. The build writes a block's style into the
 * page as text, so a value read from a record is judged whole: a hex, a colour
 * word, a colour function, or `var()`, `color-mix()` and
 * `light-dark()` of colours. Anything else, a misspelled name included, is no
 * colour.
 */
export function isColour(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 200) return false
  const v = value.trim().toLowerCase()
  if (HEX.test(v) || COLOUR_WORDS.has(v) || CHANNELS.test(v) || COLOR_SPACE.test(v)) return true
  if (COMPUTED.test(v)) return argumentsOf(v) !== undefined && [...v.matchAll(/([\w-]*)\(/g)].every((m) => m[1] === '' || CALLS.test(m[1] ?? ''))
  const name = /^(var|color-mix|light-dark)\(/.exec(v)?.[1]
  const args = name ? argumentsOf(v) : undefined
  if (!args) return false
  if (name === 'var') return /^--[\w-]+$/.test(args[0] ?? '') && (args.length === 1 || (args.length === 2 && isColour(args[1])))
  if (name === 'light-dark') return args.length === 2 && args.every(isColour)
  return args.length === 3 && /^in [a-z0-9 -]+$/.test(args[0] ?? '') && args.slice(1).every((a) => isColour(a.replace(/^\d+(?:\.\d+)?%\s+|\s+\d+(?:\.\d+)?%$/, '')))
}
