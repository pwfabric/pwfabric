/**
 * The number of every finding `pwf` prints: `PWF2232 PACK_NOT_CACHED`.
 *
 * This list is the only source. The name is the finding's code and its
 * identity everywhere; the number is a short, stable thing to search for.
 *
 * Rules, checked by tests:
 *  - a code a source raises has a number, and one number only;
 *  - a number lies in the range of what the finding is about;
 *  - a number is given once and never used again. A finding that is no longer
 *    raised keeps its line, marked with the version that retired it
 *    (`[1234, 'OLD_CODE', '5.3.0']`); the line is never deleted and its
 *    number never given to another code.
 *
 * A new finding takes the next free number of its group (the hundreds).
 *
 * @module @pwfabric/contracts/findings
 */

/** What a thousand of numbers is about. */
export const FINDING_RANGES = [
  { from: 1000, name: 'app and pages' },
  { from: 2000, name: 'packs and versions' },
  { from: 3000, name: 'data and connections' },
  { from: 4000, name: 'sign-in and access' },
  { from: 5000, name: 'theme and look' },
  { from: 6000, name: 'blocks and forms' },
  { from: 7000, name: 'build and environment' },
] as const

export type FindingRange = (typeof FINDING_RANGES)[number]['name']

/** One line of the list: the number, the code and, once it is no longer raised, the version that retired it. */
export type FindingEntry = readonly [number: number, code: string, retired?: string]

/** The list, range by range. */
export const FINDING_LIST: Readonly<Record<FindingRange, readonly FindingEntry[]>> = {
  'app and pages': [
    // The folder and its files
    [1001, 'APP_UNREADABLE'],
    [1002, 'NOT_AN_APP'],
    [1003, 'IDENTITY_MISSING'],
    [1004, 'IDENTITY_INVALID'],
    [1005, 'JSON_INVALID'],
    [1007, 'DEFINITION_INVALID'],
    [1008, 'EDIT_POLICY_INVALID'],
    [1009, 'UNSAFE_PATH'],
    [1010, 'PATH_CONFLICT'],
    [1011, 'CASE_CONFLICT'],
    [1012, 'UNKNOWN_TOP_LEVEL'],
    [1013, 'APP_UNEXPECTED_FILE'],
    [1014, 'LEGACY_ASSETS_FOLDER'],
    [1015, 'APP_PUBLIC_RESERVED'],
    [1016, 'APP_PUBLIC_SCRIPT'],
    // Pages and the layout
    [1101, 'ENTRY_NOT_A_PAGE'],
    [1102, 'APP_ENTRY_NOT_IN_ORDER'],
    [1103, 'APP_SURFACE_MISSING'],
    [1104, 'APP_SURFACE_DUPLICATE'],
    [1105, 'APP_SURFACE_NOT_SERVED'],
    [1106, 'APP_NOT_FOUND_IS_A_ROUTE'],
    [1107, 'APP_SIGN_IN_IS_A_ROUTE'],
    [1108, 'APP_PLAN_SURFACE_MISMATCH'],
    [1109, 'PAGE_KEY_RESERVED'],
    [1110, 'RECEIPT_INVALID'],
    [1111, 'RECEIPT_WIRING_MISPLACED'],
    [1112, 'APP_LAYOUT_INVALID'],
    [1113, 'APP_LAYOUT_SLOT'],
    // Words and languages
    [1201, 'MESSAGES_MISSING'],
    [1202, 'MESSAGES_INVALID'],
    [1203, 'MESSAGES_LOCALE_MISSING'],
    [1204, 'APP_LOCALES_INVALID'],
    [1205, 'APP_ADDRESS_CONFLICT'],
    [1206, 'BLOCK_DEFAULT_COPY'],
    [1207, 'ERROR_BOUND_AS_TEXT'],
    // What app/plan.json asks of the site
    [1301, 'ORIGIN_INVALID'],
    [1302, 'IMAGE_INVALID'],
    [1303, 'PLAN_TITLE_TEMPLATE_INVALID'],
    [1304, 'PLAN_SCRIPT_INVALID'],
    [1305, 'PLAN_HEADER_INVALID'],
    [1306, 'PLAN_REDIRECT_INVALID'],
    [1307, 'PLAN_FRAME_ANCESTORS_INVALID'],
    // Media
    [1401, 'MEDIA_DECLARATION_INVALID'],
    [1402, 'MEDIA_FILE_MISSING'],
    [1403, 'MEDIA_FILE_UNRECORDED'],
    [1404, 'MEDIA_UNDECLARED'],
    [1405, 'MEDIA_UNRESOLVED'],
    [1406, 'MEDIA_HASH_MISMATCH'],
    [1407, 'MEDIA_PROVENANCE_INVALID'],
    [1408, 'MEDIA_PROVENANCE_PATH_MISSING'],
    [1409, 'MEDIA_SVG_UNSAFE'],
    // A page for every visitor
    [1501, 'IMAGE_ALT_MISSING'],
    [1502, 'HEADING_STRUCTURE'],
    [1503, 'SKIP_LINK_MISSING'],
    [1504, 'MAIN_LANDMARK_MISSING'],
  ],
  'packs and versions': [
    // The pack folder
    [2001, 'FORMAT_VERSION_UNSUPPORTED'],
    [2002, 'LAYOUT_MIXED'],
    [2003, 'LAYOUT_ROOTLESS'],
    [2004, 'UNKNOWN_ATOM_FAMILY'],
    [2005, 'DUPLICATE_ATOM'],
    [2006, 'DOC_FILE'],
    // The engine a folder is made for
    [2101, 'RUNTIME_UNSUPPORTED'],
    [2102, 'RUNTIME_CONTRACT_EXCLUDED'],
    [2103, 'RUNTIME_NOT_DECLARED'],
    [2104, 'ENGINE_RANGE_EXCLUDED'],
    [2105, 'ENGINES_IGNORED'],
    [2106, 'REQUIRES_EXCLUDES_PIN'],
    // Pinned packs and their copies
    [2230, 'PIN_INVALID'],
    [2231, 'PIN_NOT_CACHED'],
    [2232, 'PACK_NOT_CACHED'],
    [2233, 'PIN_HASH_MISMATCH'],
    [2234, 'PACK_PIN_MISMATCH'],
    [2235, 'PACK_UNREADABLE'],
    [2236, 'PACK_IDENTITY_MISMATCH'],
    // Which packs may run
    [2301, 'TRUST_POLICY_INVALID'],
    [2302, 'PACK_NOT_APPROVED'],
    [2303, 'PACK_VIEW_ONLY'],
  ],
  'data and connections': [
    // A page's sources
    [3001, 'SOURCE_ID_DUPLICATE'],
    [3002, 'SOURCE_ID_RESERVED'],
    [3003, 'SOURCE_LIMIT_DEFAULT'],
    [3004, 'ENDPOINT_NAMES_SOURCE'],
    [3005, 'FIELD_UNKNOWN'],
    [3006, 'STATUS_KEY_UNKNOWN'],
    [3007, 'SOURCE_CYCLE'],
    [3008, 'SOURCE_RECORD_ID_INVALID'],
    [3009, 'SOURCE_RECORD_ID_SUGGESTED'],
    [3010, 'STATIC_DATA_EXPRESSION'],
    [3011, 'WRITE_VALUES_MISSING'],
    [3012, 'WHEN_TRUE_ACTION_REFUSED'],
    // The app's records
    [3101, 'ENTITY_INVALID'],
    [3102, 'ENTITY_UNDECLARED'],
    [3103, 'SEED_INVALID'],
    [3104, 'APP_CONTENT_INVALID'],
    [3105, 'APP_CONTENT_ID'],
    [3106, 'APP_CONTENT_UNDECLARED'],
    [3107, 'APP_UNIQUE_UNENFORCED'],
    [3108, 'ENTITY_FIELD_RULE'],
    // Connections
    [3201, 'CONNECTION_INVALID'],
    [3202, 'CONNECTION_DUPLICATE'],
    [3203, 'CONNECTION_NOT_FOUND'],
    [3204, 'CONNECTION_UNUSED'],
    [3205, 'CONNECTION_PAGE_SOURCES_INVALID'],
    [3206, 'CONNECTION_PATHS_UNDERIVED'],
    [3207, 'CONNECTION_PATH_UNDECLARED'],
    [3208, 'CREDENTIAL_DROPPED'],
    [3209, 'ENGINE_NOT_COMPILED'],
  ],
  'sign-in and access': [
    // Sign-in
    [4001, 'AUTH_METHOD_INVALID'],
    [4002, 'AUTH_NO_WAY_IN'],
    [4003, 'PROVIDER_INVALID'],
    [4004, 'REGISTRATION_UNSTATED'],
    [4005, 'INSECURE_TOKEN_URL'],
    [4006, 'SOURCE_NEEDS_SIGN_IN'],
    // Who may do what with the records
    [4101, 'ACCESS_RULE_MISSING'],
    [4102, 'APP_ACCESS_RULE'],
    [4103, 'APP_ACCESS_MATCH'],
    [4104, 'APP_ACCESS_AGGREGATE'],
    [4105, 'APP_CONTENT_UNREADABLE'],
    [4106, 'ACCESS_CREATE_CANNOT_ASSIGN'],
    [4107, 'ACCESS_VIEW_MISSING'],
  ],
  'theme and look': [
    // The theme
    [5001, 'APPEARANCE_SHAPE_MIXED'],
    [5002, 'THEME_NOT_FOUND'],
    [5003, 'THEME_BASE_NOT_FOUND'],
    [5004, 'THEME_BASE_CYCLE'],
    [5005, 'THEME_APP_UNREACHED'],
    [5006, 'THEME_LITERAL_COLOR'],
    [5007, 'THEME_LITERAL_LOOK'],
    [5008, 'THEME_DARK_DERIVED'],
    [5009, 'THEME_BLOCK_UNKNOWN'],
    [5010, 'THEME_BLOCK_TOKEN_UNKNOWN'],
    [5011, 'THEME_BLOCK_TOKEN_TYPE'],
    [5012, 'THEME_BLOCK_TOKEN_NO_DARK'],
    [5013, 'THEME_CONTRAST_TEXT'],
    [5014, 'THEME_CONTRAST_CONTROL'],
    [5015, 'THEME_VALUE_UNSAFE'],
    // Fonts
    [5101, 'FONT_FILE_INVALID'],
    [5102, 'FONT_FILES_MISSING'],
    [5103, 'FONT_METRICS_UNREADABLE'],
    // Icons
    [5201, 'FAVICON_INVALID'],
    [5202, 'APP_ICON_INVALID'],
    [5203, 'APP_ICON_UNUSED'],
    [5204, 'ICON_UNKNOWN'],
    [5205, 'ICON_UNCHECKED'],
  ],
  'blocks and forms': [
    // A block on a page
    [6001, 'UNKNOWN_BLOCK_TYPE'],
    [6002, 'BLOCK_TYPE_AMBIGUOUS'],
    [6003, 'BLOCK_TYPE_SHADOWED'],
    [6004, 'BLOCK_ID_DUPLICATE'],
    [6005, 'BLOCK_REPEAT_INVALID'],
    [6006, 'BEHAVIOR_EVENT_INVALID'],
    // Its props
    [6101, 'BLOCK_PROP_UNKNOWN'],
    [6102, 'BLOCK_PROP_ENUM'],
    [6103, 'BLOCK_PROP_TYPE'],
    [6104, 'BLOCK_PROP_SHAPE'],
    [6105, 'BLOCK_PROP_NOT_BINDABLE'],
    [6106, 'BLOCK_PROP_WITH_CHILDREN'],
    [6107, 'BLOCK_PROP_DECLARATION'],
    [6108, 'BLOCK_PROP_BINDING_SOURCE'],
    [6109, 'FRAME_ORIGIN_UNKNOWN'],
    [6110, 'BLOCK_STYLE_EXPRESSION'],
    [6111, 'BLOCK_KEY_UNKNOWN'],
    [6112, 'BLOCK_STYLE_USE_LAYOUT', '5.3.0'],
    [6113, 'MAP_EXPRESSION_COMPUTED'],
    [6114, 'BLOCK_KEY_NOT_READ'],
    [6115, 'EXPRESSION_NAME_UNKNOWN'],
    // A block's own files
    [6201, 'BLOCK_ENTRY_MISSING'],
    [6202, 'BLOCK_EVENT_INVALID'],
    [6203, 'BLOCK_ORIGIN_INVALID'],
    [6204, 'BLOCK_IMPORTS_ZOD'],
    [6205, 'BLOCK_IMPORT_NOT_COMPANION'],
    [6206, 'CONTAINER_QUERY_ON_SELF'],
    // Forms
    [6301, 'FORM_FIELD_DUPLICATE'],
    [6302, 'PATTERN_INVALID'],
    [6303, 'ON_SUCCESS_NOT_RUN'],
    // Capabilities
    [6401, 'CAPABILITY_INVALID'],
    [6402, 'CAPABILITY_NAMESPACE_INVALID'],
    [6403, 'CAPABILITY_NAMESPACE_DUPLICATE'],
    [6404, 'CAPABILITY_NOT_CALLABLE'],
  ],
  'build and environment': [
    // Where pwf runs
    [7001, 'NODE_TOO_OLD'],
    [7002, 'INTERNAL'],
    [7003, 'HOST_ENTRY_IGNORED'],
    // Compiling
    [7101, 'ESBUILD_FAILED'],
    [7102, 'INVALID_INPUT'],
    [7103, 'PATH_ESCAPE'],
    [7104, 'UNRESOLVED_IMPORT'],
    [7105, 'NON_HOST_IMPORT'],
    [7106, 'HOST_SUBPATH_IMPORT'],
    [7107, 'ZOD_IMPORT'],
    [7108, 'NOT_A_COMPANION'],
    [7109, 'UNSUPPORTED_FILE'],
    [7110, 'BUNDLE_TOO_LARGE'],
    [7111, 'SCREEN'],
    [7112, 'BLOCK_NOT_COMPILED'],
    [7113, 'CAPABILITY_NOT_COMPILED'],
    [7114, 'HOST_MODULE_INVALID'],
    [7115, 'EXECUTION_BLOCKED'],
    // The first paint
    [7201, 'STATIC_PAINT_SANDBOX_REQUIRED'],
    [7202, 'STATIC_PAINT_SANDBOX_UNAVAILABLE'],
    [7203, 'STATIC_PAINT_UNAVAILABLE'],
    [7204, 'STATIC_PAINT_PAGE'],
    [7205, 'STATIC_PAINT_BLOCK'],
    [7206, 'STATIC_PAINT_CAPABILITY'],
    [7207, 'STATIC_PAINT_WIDTH'],
  ],
}

/** Codes of the same shape that have no number, each with why. */
export const UNNUMBERED_FINDINGS: Readonly<Record<string, string>> = {
  UNKNOWN_PROP: 'the renderer says it in the browser while a page is drawn; pwf never prints it (validate and build report BLOCK_PROP_UNKNOWN)',
  TEMPLATE_ON_UNBINDABLE: 'the renderer says it in the browser while a page is drawn; pwf never prints it (validate and build report BLOCK_PROP_NOT_BINDABLE)',
}

/** One numbered finding. */
export interface NumberedFinding {
  readonly code: string
  /** As printed: `PWF2232`. */
  readonly number: string
  readonly range: FindingRange
  /** The version that retired it: no longer raised, its number never given again. */
  readonly retired?: string
}

/** Every numbered finding, in number order. */
export const FINDINGS: readonly NumberedFinding[] = FINDING_RANGES.flatMap(({ name }) =>
  FINDING_LIST[name].map(([number, code, retired]) => ({ code, number: `PWF${number}`, range: name, ...(retired !== undefined ? { retired } : {}) }))
)

const NUMBERS: ReadonlyMap<string, string> = new Map(FINDINGS.map((f) => [f.code, f.number]))

/** `PWF2232` for `PACK_NOT_CACHED`; undefined for a code with no number. */
export function findingNumber(code: string): string | undefined {
  return NUMBERS.get(code)
}

/** A code as it is printed: `PWF2232 PACK_NOT_CACHED`, or the code alone when it has no number. */
export function findingLabel(code: string): string {
  const number = findingNumber(code)
  return number === undefined ? code : `${number} ${code}`
}

/** The finding as data, with `number` right after its `code` (absent when the code has none). */
export function withFindingNumber<T extends { readonly code?: string | undefined }>(finding: T): T & { readonly number?: string } {
  const number = finding.code === undefined ? undefined : findingNumber(finding.code)
  if (number === undefined) return finding
  return Object.fromEntries(Object.entries(finding).flatMap((e) => (e[0] === 'code' ? [e, ['number', number]] : [e]))) as unknown as T & { readonly number: string }
}
