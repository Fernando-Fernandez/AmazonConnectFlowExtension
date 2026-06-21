// Shared configuration and per-render state for the popup. Loaded first (before
// flowUtils.js and the other popup scripts) so every later script sees these
// constants and the mutable `last*` flow state. Plain classic script: these
// top-level bindings live in the shared global scope, not on window.

// set default dimensions
const SPACE_INCREASE_FACTOR = 1.25; // from 1.2
const RECT_PADDING = 0;
const MAX_RECT_WIDTH = 220;
const ELEMENT_CORNER_RADIUS = 6; // outer-corner rounding for flow elements
const FONT_WIDTH = 6;
const HEADER_FONT_WIDTH = 9;
const WORD_WRAP_LIMIT = Number( MAX_RECT_WIDTH / FONT_WIDTH ) - 1;
const LINE_WORD_WRAP_LIMIT = 140;
const FONT_HEIGHT = 17;
const SVG_NAMESPACE_URI = "http://www.w3.org/2000/svg";
const HEADER_HEIGHT = 25;
const SUCCESS_LINE_COLOR = "lightgreen";
const ERROR_LINE_COLOR = "#ffb3b3"; //was "lightcoral";
const NORMAL_LINE_COLOR = "silver";
const SUCCESS_TEXT_COLOR = "green";
const ERROR_TEXT_COLOR = "red";
const NORMAL_TEXT_COLOR = "dimgray";
const OFFSET_TEXT_TO_LINE_Y = -5;
// orthogonal connector routing
const OBSTACLE_CLEARANCE = 25;   // gap a connector keeps from element rectangles
const LANE_SPACING = 21;         // spacing between parallel connectors on one side
const LANE_EDGE_PAD = 14;        // offset of the first lane from the element corner
const MAX_BODY_HEIGHT = 220;     // cap on element growth to seat incoming lanes
// column reflow: widen inter-column gaps so vertical connector lanes have room
const COLUMN_CLUSTER_TOLERANCE = 80; // elements within this x-range form one column
const MIN_LANE_WIDTH = 36;           // horizontal room reserved per vertical lane in a gap
// ACTION_TYPE_MAP and the pure description/word-wrap/payload helpers are
// provided by scripts/flowUtils.js, loaded right after this script in popup.html.
// chrome.storage keys: the selected provider, plus a per-provider key and model
const PROVIDER_PREF_KEY = 'aiProvider';
const providerKeyName = ( id ) => `key_${ id }`;
const providerModelName = ( id ) => `model_${ id }`;
// key used by versions before multi-provider support; the OpenAI key migrates from it
const LEGACY_OPENAI_KEY = 'openAIKey';
// latest flow data, captured per render for the Markdown export
let lastFlowTable = '';        // the Markdown element table (also fed to the AI)
let lastContactFlowContent;    // parsed content, for summary + linter in the doc
let lastFlowName = '';
let lastFlowDescription = '';
let lastSvgMarkup = '';        // serialized diagram, set once the SVG view renders
let lastAiResponse = '';       // last successful AI answer, if any
let lastFlowKey = '';          // identity of the captured flow, to drop stale caches
