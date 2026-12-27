/**
 * `pwf validate [dir]` — checks a pwpack folder and its pinned packs.
 */
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { boolFlag, guard, stringFlag } from './lib/flags.js'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { withFindingNumber } from '@pwfabric/contracts/findings'
import { checkEditedFile } from '@pwfabric/contracts/edit-policy'
import type { EditPolicy } from '@pwfabric/contracts/edit-policy'
import { assemblePwapp } from '../dev/assemble.js'
import { resolveFrom } from './lib/project.js'
import { countLine, printIssues, validateFolder } from './lib/report.js'

export async function runValidate(args: ParsedArgs, io: CommandIO): Promise<number> {
  const root = resolveFrom(io.cwd, args.positionals[0])
  const { result } = await validateFolder(root)
  const editedDir = stringFlag(args, 'edited')
  if (editedDir !== undefined) return runValidateEdited(root, resolveFrom(io.cwd, editedDir), io, boolFlag(args, 'json'), result.ok)
  if (boolFlag(args, 'json')) {
    io.out(JSON.stringify({ ...result, issues: result.issues.map(withFindingNumber) }, null, 2))
    return result.ok ? 0 : 1
  }
  const who = result.identity ? `${result.identity.id}@${result.identity.version}` : root
  printIssues(io, result.issues)
  const summary = `${who}: ${result.ok ? 'valid' : 'invalid'} (${countLine(result.issues)}; layout ${result.layout}; ${result.atoms.length} atoms)`
  if (result.ok) io.out(summary)
  else io.err(summary)
  return result.ok ? 0 : 1
}

/** `--edited <dir>`: the app's files as an administrator edited them in the library, judged against the built app and its edit policy. */
async function runValidateEdited(root: string, dir: string, io: CommandIO, asJson: boolean, projectOk: boolean): Promise<number> {
  const built = await assemblePwapp(root)
  const read = (name: string): unknown => {
    const b = built.files.get(name)
    return b ? JSON.parse(new TextDecoder().decode(b)) : undefined
  }
  const policy = read('pwpack/edit-policy.json') as EditPolicy | undefined
  if (!policy) { io.err('this app declares no app/definitions/edit-policy.json'); return 1 }
  const manifest = (read('blocks/manifest.json') ?? []) as never[]
  const fontList = ((read('pwpack/appearance.json') as { theme?: { fonts?: { family?: string }[] } } | undefined)?.theme?.fonts ?? []).map((f) => f.family ?? '')
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : n.endsWith('.json') ? [join(d, n)] : []))
  const results: { file: string; ok: boolean; reasons: readonly string[] }[] = []
  for (const abs of walk(dir)) {
    const file = relative(dir, abs).split(sep).join('/')
    let edited: unknown
    try { edited = JSON.parse(readFileSync(abs, 'utf8')) } catch { results.push({ file, ok: false, reasons: [`${file}: not valid JSON`] }); continue }
    const v = checkEditedFile({ file, bundled: read(`pwpack/${file}`), edited, policy, manifest, fonts: fontList })
    results.push({ file, ok: v.ok, reasons: v.reasons })
  }
  const ok = projectOk && results.every((r) => r.ok)
  if (asJson) io.out(JSON.stringify({ ok, files: results }, null, 2))
  else {
    for (const r of results) {
      if (r.ok) io.out(`edited ${r.file}: accepted`)
      else io.err(['edited ' + r.file + ': REFUSED (the bundled copy would be used)', ...r.reasons.map((x) => '  - ' + x)].join('\n'))
    }
    io.out(`${results.length} edited file(s), ${results.filter((r) => !r.ok).length} refused`)
  }
  return ok ? 0 : 1
}

export const validate: Command = {
  name: 'validate',
  summary: 'Check a pwpack folder and the packs it pins',
  usage: `pwf validate [dir] [--json] [--edited <dir>]

  dir      the pwpack folder (default: the current folder)
  --json   print the raw result (ok, issues, identity, layout, atoms); an issue has its number beside its code
  --edited <dir>  also judge the app's files as edited in a library (same paths as pwpack/: appearance.json, surfaces/home.receipt.json, messages/tr.json) against the app's edit policy (app/definitions/edit-policy.json)

Every finding is printed with its number and its code, PWF2232 PACK_NOT_CACHED:
both are stable, and the number is never given to another finding. The
thousands say what it is about: 1 the app and its pages, 2 packs and versions,
3 data and connections, 4 sign-in and access, 5 the theme and look, 6 blocks
and forms, 7 the build and where it runs.

Every packs[] pin is looked up in .pwf/packs/<id>@<version>/: a build that is
not there (PIN_NOT_CACHED) and one whose content hash differs from the pin
(PIN_HASH_MISMATCH) are errors. Every block in app/surfaces/*.receipt.json is checked
against its block's manifest (definition.props[].jsonSchema): an undeclared
prop (BLOCK_PROP_UNKNOWN), a value outside the prop's enum (BLOCK_PROP_ENUM)
or of the wrong JSON type (BLOCK_PROP_TYPE) is a warning; {{…}} bindings are
not checked, except that a {{…}} in a prop the manifest declares
bindable: false is a warning (BLOCK_PROP_NOT_BINDABLE): it renders as written.
A {{…}} that reads a name nothing on the page provides is a warning
(EXPRESSION_NAME_UNKNOWN): it is empty there. Braces meant as text are written
{{'{{'}}Product}}, which draws {{Product}}. An expression that allows for a
missing name (x ?? 'y', !x, a comparison) is not judged.
A {{…}} in a block's style is an error (BLOCK_STYLE_EXPRESSION): style values
are written as they stand, never resolved.
A member a block node does not have (events, onClick …) is a warning
(BLOCK_KEY_UNKNOWN): nothing reads it. loadingWhen and errorWhen on a block
node are carried, not read (BLOCK_KEY_NOT_READ, a note): use the block's props.
A binding that reads a root the prop's bindableFrom does not name (a source's
rows where only state may go) is an error (BLOCK_PROP_BINDING_SOURCE): the
runtime leaves the prop out.
A value of the right type that breaks the rest of its declared shape (a
bound, length, pattern, format, or a member of a nested object or array
item) is a warning too (BLOCK_PROP_SHAPE): the block gets it as written.
A prop the manifest declares withChildren: false (one feeding a mode the
block's children replace, such as a list's own rows) set on a block that has
children is a warning (BLOCK_PROP_WITH_CHILDREN): the block draws the
children and ignores the prop.
\`pwf build\` refuses what validate refuses and prints the same warnings, so an
app is judged before it ships, not in the visitor's browser. What only a build
can tell is the build's: code that does not compile, the first paint, and a
file it writes clashing with a header, a redirect or a public file of the app.

Also errors, as the build cannot go on from them: ENTRY_NOT_A_PAGE (app.entry is
not in app.surfaceOrder), RECEIPT_INVALID (a page is not an object with
"blocks"), MESSAGES_INVALID (a message that is not a string, or a plural the
runner cannot pick), ORIGIN_INVALID and IMAGE_INVALID (app/plan.json "origin" is
more than scheme and host; "image" names no file of the app),
PLAN_HEADER_INVALID, PLAN_REDIRECT_INVALID, PLAN_FRAME_ANCESTORS_INVALID,
EDIT_POLICY_INVALID, and
EXECUTION_BLOCKED (the app's id or version, a pack's, or a block's own folder
name is not of the form a block can run under; the message names which).

The manifest is a block's only definition of its props (3.0). A source file
that imports zod is an error (BLOCK_IMPORTS_ZOD; \`pwf migrate blocks\` moves
the schema into the manifest), an \`@container\` rule that styles the element
declaring the container is a warning (CONTAINER_QUERY_ON_SELF: a container query
is measured on the nearest ancestor container, never on the element itself, so
the rule never applies), and a prop declaration the runtime cannot
read, or whose default does not fit it, is a warning (BLOCK_PROP_DECLARATION).
An entity field rule the record server cannot keep (a length or pattern on a
field that is not text or e-mail, a bad length, a pattern that is not a
regular expression, min over max) is a warning (ENTITY_FIELD_RULE).
A block's relative value import of a file that is neither shared lib code
(atoms/lib/) nor a _shared-* file is an error (BLOCK_IMPORT_NOT_COMPANION):
the build refuses it as NOT_A_COMPANION. HOST_SUBPATH_IMPORT (error): a block
or capability imports a part of a package the page carries that the page does
not (react-dom/client), so it would never load. A requires range the pinned build of
that pack does not satisfy is a warning (REQUIRES_EXCLUDES_PIN; below 1.0.0 a
caret range means one minor only).

The app writes every word. MESSAGES_MISSING lists the runner message ids the
app can reach (its sign-in screen, account labels, not-found page …) that
app/plan.json messages does not set, and the ui.* words placed blocks read
of their own (each block manifest's definition.messages, unless the receipt
sets the prop that replaces the word, or turns off the part that reads it): an error, as the engine writes no
words of its own (the visitor would read nothing there). BLOCK_DEFAULT_COPY (warning): a placed block
shows its manifest's default for a copy prop the receipt does not set.
Sign-in (app/definitions/auth.json): AUTH_METHOD_INVALID (error), "methods"
names a way in other than "password"; a third-party sign-in is declared under
"providers" (PROVIDER_INVALID, an error, when an entry is not valid). Warnings: AUTH_NO_WAY_IN, sign-in is
required or an access rule grants records to a signed-in visitor (member, a
role, own, a match on the caller) but "methods" names no way to sign in;
REGISTRATION_UNSTATED, a password door that leaves "registration" to its
default (open when sign-in is optional); ACCESS_CREATE_CANNOT_ASSIGN, a role
that may create records of a model with a "match" rule but holds no "update"
on it without own or match: every create it makes for someone else (the
matched field set to another person's value) is refused 403.
HOST_MODULE_INVALID (error): app/host.mjs does not compile. It is compiled as
\`pwf build\` compiles it, never run.
ERROR_BOUND_AS_TEXT (warning): a receipt shows {{__errors.*}} or a
statusKeys.reason/detail value as text instead of branching on it.
STATUS_KEY_UNKNOWN (warning): a statusKeys names a member the runtime never
writes (2.2's message).
ENDPOINT_NAMES_SOURCE (warning): a rest source's endpoint reads another data
source; an endpoint's expressions see page state (state.*) only, so the address
resolves to nothing. FORM_FIELD_DUPLICATE (warning): two fields of one name in
one form; both are sent, and a hidden required one blocks the form.
SOURCE_CYCLE (error): data sources whose queries read each other in a circle;
each waits for the other's rows, so none is ever asked. ON_SUCCESS_NOT_RUN
(warning): an onSuccess names a write or an auth:* action (or, in a capability
action's own, a capability action), which is not run there. RUNTIME_CONTRACT_EXCLUDED (error): the app or a pinned
pack declares a runtime contract this engine does not implement (another
major, or a minor above the engine's); \`pwf build\` refuses it too.
ENGINE_RANGE_EXCLUDED (error): the same for a folder with no runtime that
declares an engines.pwfabric range this engine is not in. RUNTIME_NOT_DECLARED
(warning): the folder declares engines.pwfabric and no runtime; add "runtime"
(the major, e.g. "4") and remove engines. ENGINES_IGNORED (info): a folder
declares both; runtime decides.
Look and accessibility (report mode: all warnings, never a failure):
THEME_CONTRAST_TEXT / THEME_CONTRAST_CONTROL: a pair of the app's theme or a
page's own (light and dark, as its mode policy draws them) under its line —
text 4.5:1; the focus ring, a control edge and a selected fill 3:1 (7 / 4.5
at high contrast); text and textMuted are measured as written.
IMAGE_ALT_MISSING: a placed picture (a block declaring src and alt) with no
alt prop (alt: "" marks it decorative) that app/media does not declare
decorative (\`pwf media add --decorative\`);
a {{…}} alt or src is not judged. FRAME_ORIGIN_UNKNOWN: an embed (a block
named embed or iframe) whose src gives no host the policy can allow in
frame-src ({{state.url}}, or an expression in the host): the browser leaves
the frame empty; write the host and bind the rest. ICON_UNKNOWN: an icon name neither the
app's own icons (app/icons/<name>.svg) nor the packs' icon set carry (drawn
as an empty circle), written or read as {{item.<field>}} from rows the app
ships (a static source, app/content records); ICON_UNCHECKED (info): an icon
name bound to data validate cannot read, with the field named. APP_ICON_INVALID: an app icon had unsafe content
removed (anything but path, circle, rect, line, polyline, polygon, ellipse,
g and their geometry and paint), its viewBox is not 0 0 24 24, it is
fill-based or paints a hard colour where the set is stroked in currentColor,
or it gives no icon (a bad name, unreadable). APP_ICON_UNUSED (info): an app
icon no page names. SKIP_LINK_MISSING and
MAIN_LANDMARK_MISSING: on a page that draws a navigation bar, no skip link
(a navbar's skipTo, or a link to "#<main id>" placed before the bar, such as
a link block first in the layout, shown on focus; a bottom bar or app rail
draws none), a skip link naming no block, or no block with landmark "main". HEADING_STRUCTURE: a second h1, or
a skipped level, among heading blocks drawn on every visit. PATTERN_INVALID
(an error): a field's written pattern that does not compile with the v flag,
which the browser then ignores (the field never errs). A finding the
layout gives every page is reported once, at the layout.
Exit code 1 when there is any error, 0 otherwise.`,
  run: (args, io) => guard('validate', io, () => runValidate(args, io)),
}
