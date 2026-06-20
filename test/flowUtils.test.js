"use strict";

const test = require( "node:test" );
const assert = require( "node:assert/strict" );

const {
    ACTION_TYPE_MAP,
    MAX_DATA_CHARS,
    PROVIDERS,
    QUICK_PROMPTS,
    removePrefixes,
    getDescriptionOfStructure,
    getFullDescription,
    getConditionSummary,
    wordWrapTextIntoRows,
    buildProviderRequest,
    parseProviderResponse,
    summarizeActions,
    lintFlow,
    humanizeArn,
    arnNameMap,
    buildMarkdownDoc,
    segmentCrossesRect,
    routeOrthogonal,
    pathMidpoint,
    countIncomingConnectors,
    countOutgoingConnectors,
    laneAssignmentOrder,
    pickLabelPoint,
    clusterColumns,
    computeColumnReflow,
    clampToEdge,
    dedupePoints,
    getRoundedRectPath,
    segmentBlocked,
    buildConnectorList,
} = require( "../scripts/flowUtils.js" );

test( "ACTION_TYPE_MAP maps known Connect action types to friendly labels", () => {
    assert.equal( ACTION_TYPE_MAP.get( "DisconnectParticipant" ), "Disconnect" );
    assert.equal( ACTION_TYPE_MAP.get( "EndFlowExecution" ), "END FLOW" );
    assert.equal( ACTION_TYPE_MAP.get( "InvokeLambdaFunction" ), "Invoke AWS Lambda" );
} );

test( "removePrefixes strips $.Attributes / $.External / $.Lex prefixes", () => {
    assert.equal( removePrefixes( "$.Attributes.foo" ), " foo" );
    assert.equal( removePrefixes( "$.External.bar" ), " bar" );
    assert.equal( removePrefixes( "$.Lex.intent" ), " intent" );
    assert.equal( removePrefixes( "$.plain" ), " plain" );
    assert.equal( removePrefixes( "no prefix here" ), "no prefix here" );
} );

test( "removePrefixes coerces non-string values instead of throwing", () => {
    assert.equal( removePrefixes( 3 ), "3" );
    assert.equal( removePrefixes( true ), "true" );
    assert.equal( removePrefixes( 0 ), "0" );
} );

test( "getDescriptionOfStructure does not throw on numeric/boolean values", () => {
    let result;
    assert.doesNotThrow( () => {
        result = getDescriptionOfStructure( "Param", { count: 3, enabled: true } );
    } );
    assert.ok( result.includes( "Param: count: 3" ) );
    assert.ok( result.includes( "Param: enabled: true" ) );
} );

test( "wordWrapTextIntoRows wraps words to the row limit", () => {
    assert.deepEqual( wordWrapTextIntoRows( "one two three", 8 ), [ "one two", "three" ] );
} );

test( "wordWrapTextIntoRows treats | as an explicit row break", () => {
    assert.deepEqual( wordWrapTextIntoRows( "a | b", 140 ), [ "a", "b" ] );
} );

test( "wordWrapTextIntoRows substitutes Connect tokens for readable labels", () => {
    assert.deepEqual( wordWrapTextIntoRows( "Equals", 140 ), [ "=" ] );
    assert.deepEqual( wordWrapTextIntoRows( "NoMatchingCondition", 140 ), [ "No match" ] );
} );

test( "getDescriptionOfStructure flattens an object and stringifies nested objects", () => {
    const result = getDescriptionOfStructure( "Param", { a: "x", b: { c: "y" } } );
    assert.ok( result.includes( "Param: a: x" ) );
    assert.ok( result.includes( 'Param: b: {"c":"y"}' ) );
} );

test( "getFullDescription includes the Text and other parameters", () => {
    const action = { Parameters: { Text: "Hello", LoopCount: "3" } };
    const result = getFullDescription( action );
    assert.ok( result.startsWith( "Hello" ) );
    assert.ok( result.includes( "LoopCount: 3" ) );
} );

test( "buildProviderRequest preserves quotes, apostrophes, newlines and backslashes verbatim", () => {
    // regression guard for the old hand-built-JSON curly-quote corruption
    const resultData = 'Flow: "Main"\nText: it\'s fine\nPath: C:\\temp';
    const req = buildProviderRequest( { provider: "openai", model: "gpt-5.4-mini", apiKey: "k", resultData, prompt: "Explain:" } );
    const content = JSON.parse( req.body ).messages[ 1 ].content;
    assert.ok( content.includes( '"Main"' ) );
    assert.ok( content.includes( "it's fine" ) );
    assert.ok( content.includes( "C:\\temp" ) );
    assert.ok( ! content.includes( "“" ) && ! content.includes( "‘" ) );
} );

test( "buildProviderRequest truncates oversized flow data", () => {
    const prompt = "Explain:";
    const resultData = "x".repeat( MAX_DATA_CHARS + 500 );
    const req = buildProviderRequest( { provider: "openai", model: "gpt-5.4-mini", apiKey: "k", resultData, prompt } );
    const content = JSON.parse( req.body ).messages[ 1 ].content;
    assert.equal( content.length, prompt.length + 1 + MAX_DATA_CHARS );
} );

test( "PROVIDERS lists the four supported providers with default models", () => {
    assert.deepEqual( Object.keys( PROVIDERS ).sort(), [ "anthropic", "gemini", "ollama", "openai" ] );
    assert.equal( PROVIDERS.anthropic.defaultModel, "claude-opus-4-8" );
    assert.equal( PROVIDERS.ollama.needsKey, false );
    assert.ok( PROVIDERS.openai.models.includes( "gpt-5.4-mini" ) );
} );

test( "buildProviderRequest builds a valid OpenAI request (GPT-5 compatible)", () => {
    const req = buildProviderRequest( { provider: "openai", model: "gpt-5.4-mini", apiKey: "sk-x", resultData: "flow text", prompt: "Explain:" } );
    assert.equal( req.url, "https://api.openai.com/v1/chat/completions" );
    assert.equal( req.headers.Authorization, "Bearer sk-x" );
    const body = JSON.parse( req.body );
    assert.equal( body.model, "gpt-5.4-mini" );
    assert.equal( body.messages[ 1 ].content, "Explain: flow text" );
    // GPT-5 rejects max_tokens/temperature; must use max_completion_tokens only
    assert.ok( body.max_completion_tokens > 0 );
    assert.ok( ! ( "max_tokens" in body ) );
    assert.ok( ! ( "temperature" in body ) );
    assert.ok( ! ( "top_p" in body ) );
} );

test( "buildProviderRequest builds a valid Anthropic request without sampling params", () => {
    const req = buildProviderRequest( { provider: "anthropic", model: "claude-opus-4-8", apiKey: "sk-ant", resultData: "flow", prompt: "Explain:" } );
    assert.equal( req.url, "https://api.anthropic.com/v1/messages" );
    assert.equal( req.headers[ "x-api-key" ], "sk-ant" );
    assert.equal( req.headers[ "anthropic-version" ], "2023-06-01" );
    assert.equal( req.headers[ "anthropic-dangerous-direct-browser-access" ], "true" );
    const body = JSON.parse( req.body );
    assert.equal( body.model, "claude-opus-4-8" );
    assert.ok( body.max_tokens > 0 );
    assert.ok( typeof body.system === "string" );
    assert.equal( body.messages[ 0 ].content, "Explain: flow" );
    // current Claude models 400 on these
    assert.ok( ! ( "temperature" in body ) );
    assert.ok( ! ( "top_p" in body ) );
} );

test( "buildProviderRequest builds Gemini and Ollama requests", () => {
    const gem = buildProviderRequest( { provider: "gemini", model: "gemini-2.5-flash", apiKey: "g-key", resultData: "f", prompt: "P:" } );
    assert.ok( gem.url.includes( "gemini-2.5-flash:generateContent" ) );
    assert.equal( gem.headers[ "x-goog-api-key" ], "g-key" );
    assert.equal( JSON.parse( gem.body ).contents[ 0 ].parts[ 0 ].text, "P: f" );

    const oll = buildProviderRequest( { provider: "ollama", model: "llama3.1", resultData: "f", prompt: "P:" } );
    assert.equal( oll.url, "http://localhost:11434/api/chat" );
    assert.equal( JSON.parse( oll.body ).stream, false );
} );

test( "buildProviderRequest throws on an unknown provider", () => {
    assert.throws( () => buildProviderRequest( { provider: "nope", resultData: "x", prompt: "y" } ) );
} );

test( "parseProviderResponse extracts text per provider shape", () => {
    assert.equal( parseProviderResponse( "openai", { choices: [ { message: { content: "hi" } } ] } ).text, "hi" );
    assert.equal( parseProviderResponse( "anthropic", { content: [ { type: "text", text: "hi" } ] } ).text, "hi" );
    assert.equal( parseProviderResponse( "gemini", { candidates: [ { content: { parts: [ { text: "hi" } ] } } ] } ).text, "hi" );
    assert.equal( parseProviderResponse( "ollama", { message: { content: "hi" } } ).text, "hi" );
} );

test( "parseProviderResponse surfaces provider errors", () => {
    assert.equal( parseProviderResponse( "openai", { error: { message: "bad key" } } ).error, "bad key" );
    assert.equal( parseProviderResponse( "ollama", { error: "model not found" } ).error, "model not found" );
} );

test( "summarizeActions counts actions, transitions and types", () => {
    const actions = [
        { Type: "MessageParticipant", Transitions: { NextAction: "b", Errors: [ { NextAction: "c" } ] } },
        { Type: "DisconnectParticipant", Transitions: {} },
    ];
    const s = summarizeActions( actions );
    assert.equal( s.actionCount, 2 );
    assert.equal( s.transitionCount, 2 );
    assert.equal( s.typeCounts[ "Play" ], 1 );
    assert.equal( s.typeCounts[ "Disconnect" ], 1 );
} );

test( "QUICK_PROMPTS exposes the primary one-click prompts", () => {
    assert.ok( Array.isArray( QUICK_PROMPTS ) && QUICK_PROMPTS.length >= 6 );
    assert.equal( QUICK_PROMPTS[ 0 ].id, "explain" );
    const ids = QUICK_PROMPTS.map( p => p.id );
    for ( const expected of [ "explain", "summarize", "audit", "journey", "endings", "decisions" ] ) {
        assert.ok( ids.includes( expected ), `missing prompt: ${ expected }` );
    }
    for ( const p of QUICK_PROMPTS ) {
        assert.ok( p.label && typeof p.prompt === "string" && p.prompt.length > 20 );
    }
} );

test( "providers list only current, non-retired models", () => {
    // OpenAI: GPT-5 family (gpt-4o / gpt-4o-mini / gpt-4.1-nano are deprecated)
    assert.equal( PROVIDERS.openai.defaultModel, "gpt-5.4-mini" );
    assert.ok( PROVIDERS.openai.models.includes( "gpt-5.5" ) );
    for ( const dead of [ "gpt-4o", "gpt-4o-mini", "gpt-4.1-nano" ] ) {
        assert.ok( ! PROVIDERS.openai.models.includes( dead ), `deprecated model present: ${ dead }` );
    }

    // Gemini: 1.5-flash/-pro and 2.0-flash have been shut down
    assert.equal( PROVIDERS.gemini.defaultModel, "gemini-2.5-flash" );
    for ( const dead of [ "gemini-1.5-flash", "gemini-1.5-pro", "gemini-2.0-flash" ] ) {
        assert.ok( ! PROVIDERS.gemini.models.includes( dead ), `shut-down model present: ${ dead }` );
    }
} );

test( "humanizeArn extracts Lambda name and Connect resource type/id", () => {
    assert.equal( humanizeArn( "arn:aws:lambda:us-west-2:162798700688:function:my_fn" ), 'Lambda "my_fn"' );
    assert.equal( humanizeArn( "arn:aws:lambda:us-west-2:1:function:my_fn:active" ), 'Lambda "my_fn"' );
    assert.ok( humanizeArn( "arn:aws:connect:us-west-2:1:instance/iid/queue/abcd1234-ef" ).startsWith( "queue abcd1234" ) );
    assert.equal( humanizeArn( "not-an-arn" ), "not-an-arn" );
} );

test( "lintFlow flags unreachable, dead-end, unconnected, missing-error, loop, arn, no-terminal", () => {
    const content = {
        StartAction: "a1",
        Actions: [
            { Identifier: "a1", Type: "MessageParticipant", Transitions: { NextAction: "a2" } },
            { Identifier: "a2", Type: "InvokeLambdaFunction",
              Parameters: { LambdaFunctionARN: "arn:aws:lambda:us-west-2:1:function:fn" },
              Transitions: { NextAction: "a3", Errors: [] } },
            { Identifier: "a3", Type: "GetParticipantInput",
              Transitions: { Conditions: [ { NextAction: "", Condition: {} } ], Errors: [ { NextAction: "a4", ErrorType: "NoMatchingError" } ] } },
            { Identifier: "a4", Type: "MessageParticipant", Transitions: { NextAction: "a3" } },
            { Identifier: "orphan", Type: "MessageParticipant", Transitions: {} },
        ],
    };
    const codes = new Set( lintFlow( content ).map( f => f.code ) );
    for ( const expected of [ "unreachable", "dead-end", "unconnected-branch", "missing-error-handler", "loop", "hardcoded-arn", "no-terminal" ] ) {
        assert.ok( codes.has( expected ), `missing finding: ${ expected }` );
    }
} );

test( "lintFlow is clean for a well-formed flow", () => {
    const content = {
        StartAction: "s1",
        Actions: [
            { Identifier: "s1", Type: "MessageParticipant", Transitions: { NextAction: "s2" } },
            { Identifier: "s2", Type: "DisconnectParticipant", Transitions: {} },
        ],
    };
    assert.equal( lintFlow( content ).length, 0 );
} );

test( "lintFlow treats EndFlowModuleExecution as a valid terminal (modules not noisy)", () => {
    const moduleContent = {
        StartAction: "m1",
        Actions: [
            { Identifier: "m1", Type: "UpdateContactAttributes", Transitions: { NextAction: "m2" } },
            { Identifier: "m2", Type: "EndFlowModuleExecution", Transitions: {} },
        ],
    };
    const codes = lintFlow( moduleContent ).map( f => f.code );
    assert.ok( ! codes.includes( "no-terminal" ), "module end wrongly flagged as no-terminal" );
    assert.ok( ! codes.includes( "dead-end" ), "EndFlowModuleExecution wrongly flagged as dead-end" );
    assert.equal( codes.length, 0 );
} );

test( "arnNameMap resolves names from ActionMetadata (Lambda / module / prompt)", () => {
    const action = {
        Parameters: {
            LambdaFunctionARN: "arn:aws:lambda:us-west-2:1:function:fn",
            FlowModuleId: "arn:aws:connect:us-west-2:1:instance/i/flow-module/abc",
        },
        // metadata fields (lowercase), as merged by the popup
        parameters: { LambdaFunctionARN: { displayName: "My Lambda" } },
        audio: [ { id: "arn:aws:connect:us-west-2:1:instance/i/prompt/p1", text: "greeting.wav", type: "Prompt" } ],
        contactFlowModuleName: "My Module",
    };
    const map = arnNameMap( action );
    assert.equal( map[ "arn:aws:lambda:us-west-2:1:function:fn" ], "My Lambda" );
    assert.equal( map[ "arn:aws:connect:us-west-2:1:instance/i/prompt/p1" ], "greeting.wav" );
    assert.equal( map[ "arn:aws:connect:us-west-2:1:instance/i/flow-module/abc" ], "My Module" );
} );

test( "getFullDescription shows the metadata display name instead of the raw ARN", () => {
    const action = {
        Parameters: { LambdaFunctionARN: "arn:aws:lambda:us-west-2:1:function:fn" },
        parameters: { LambdaFunctionARN: { displayName: "My Lambda" } },
    };
    const desc = getFullDescription( action );
    assert.ok( desc.includes( "My Lambda" ) );
    assert.ok( ! desc.includes( "arn:aws:lambda" ) );
} );

test( "lintFlow hardcoded-arn finding uses the friendly name when metadata has one", () => {
    const content = {
        StartAction: "x1",
        Actions: [
            { Identifier: "x1", Type: "InvokeLambdaFunction",
              Parameters: { LambdaFunctionARN: "arn:aws:lambda:us-west-2:1:function:fn" },
              Transitions: { NextAction: "x2", Errors: [ { NextAction: "x2", ErrorType: "NoMatchingError" } ] } },
            { Identifier: "x2", Type: "DisconnectParticipant", Transitions: {} },
        ],
        Metadata: { ActionMetadata: { x1: { parameters: { LambdaFunctionARN: { displayName: "Config Retrieval" } } } } },
    };
    const finding = lintFlow( content ).find( f => f.code === "hardcoded-arn" );
    assert.ok( finding && finding.message.includes( "Config Retrieval" ) );
} );

test( "buildMarkdownDoc assembles title, summary, validation, AI, table, diagram", () => {
    const content = {
        StartAction: "a1",
        Actions: [
            { Identifier: "a1", Type: "MessageParticipant", Transitions: { NextAction: "a2" } },
            { Identifier: "a2", Type: "DisconnectParticipant", Transitions: {} },
        ],
    };
    const md = buildMarkdownDoc( {
        flowName: "Contact flow:  My Flow",
        flowDescription: "Handles inbound",
        contactFlowContent: content,
        mdTable: "My Flow\nDescription: x\n\n|Element id|Type|\n|-|-|\n|1|Play|",
        aiSummary: "This flow greets and disconnects.",
        svgMarkup: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    } );
    assert.ok( md.startsWith( "# Contact flow:  My Flow" ) );
    assert.ok( md.includes( "> Handles inbound" ) );
    assert.ok( md.includes( "## Summary" ) && md.includes( "**Blocks:** 2" ) );
    assert.ok( md.includes( "## Validation" ) && md.includes( "No validation issues found." ) );
    assert.ok( md.includes( "## AI summary" ) && md.includes( "greets and disconnects" ) );
    // table preamble (the "My Flow / Description" lines) is stripped; only the table remains
    assert.ok( md.includes( "## Elements" ) && md.includes( "|Element id|Type|" ) );
    assert.ok( ! md.includes( "Description: x" ) );
    assert.ok( md.includes( "## Diagram" ) && md.includes( "<svg" ) );
} );

test( "buildMarkdownDoc omits optional sections when data is absent", () => {
    const content = { StartAction: "a1", Actions: [ { Identifier: "a1", Type: "MessageParticipant", Transitions: {} } ] };
    const md = buildMarkdownDoc( { flowName: "F", contactFlowContent: content } );
    assert.ok( ! md.includes( "## AI summary" ) );
    assert.ok( ! md.includes( "## Diagram" ) );
    assert.ok( ! md.includes( "## Elements" ) );
    // dead-end + no-terminal should surface in validation
    assert.ok( md.includes( "## Validation" ) && /\*\*warning:\*\*/.test( md ) );
} );

test( "getConditionSummary lists operator + operands for each branch condition", () => {
    const action = { Transitions: { Conditions: [
        { Condition: { Operator: "Equals", Operands: [ "Sales" ] }, NextAction: "x" },
        { Condition: { Operator: "Equals", Operands: [ "Support" ] }, NextAction: "y" },
    ] } };
    assert.equal( getConditionSummary( action ), "Equals Sales | Equals Support" );
} );

test( "getConditionSummary is empty when there are no conditions", () => {
    assert.equal( getConditionSummary( { Transitions: { NextAction: "x" } } ), "" );
    assert.equal( getConditionSummary( {} ), "" );
} );

// helpers for router tests
const isOrthogonal = ( pts ) => pts.every( ( p, i ) => i === 0 || p.x === pts[ i - 1 ].x || p.y === pts[ i - 1 ].y );
const pathHitsRect = ( pts, rect ) => pts.some( ( p, i ) => i > 0 && segmentCrossesRect( pts[ i - 1 ].x, pts[ i - 1 ].y, p.x, p.y, rect ) );

test( "segmentCrossesRect detects interior crossings only", () => {
    const r = { x: 10, y: 10, x2: 30, y2: 30 };
    assert.equal( segmentCrossesRect( 0, 20, 40, 20, r ), true );   // horizontal through
    assert.equal( segmentCrossesRect( 20, 0, 20, 40, r ), true );   // vertical through
    assert.equal( segmentCrossesRect( 0, 5, 40, 5, r ), false );    // above
    assert.equal( segmentCrossesRect( 0, 10, 40, 10, r ), false );  // along top edge
    assert.equal( segmentCrossesRect( 0, 50, 40, 50, r ), false );  // below
} );

test( "routeOrthogonal returns a straight path when unobstructed", () => {
    const pts = routeOrthogonal( { x: 0, y: 0 }, { x: 100, y: 0 }, [] );
    assert.ok( isOrthogonal( pts ) );
    assert.deepEqual( pts[ 0 ], { x: 0, y: 0 } );
    assert.deepEqual( pts[ pts.length - 1 ], { x: 100, y: 0 } );
    assert.equal( pts.length, 2 ); // collinear merged
} );

test( "routeOrthogonal goes around an obstacle without crossing it", () => {
    const obstacle = { x: 40, y: -20, x2: 60, y2: 20 };
    const pts = routeOrthogonal( { x: 0, y: 0 }, { x: 100, y: 0 }, [ obstacle ], 10 );
    assert.ok( isOrthogonal( pts ), "path must be orthogonal" );
    assert.deepEqual( pts[ 0 ], { x: 0, y: 0 } );
    assert.deepEqual( pts[ pts.length - 1 ], { x: 100, y: 0 } );
    assert.equal( pathHitsRect( pts, obstacle ), false, "path must not cross the obstacle" );
    assert.ok( pts.length > 2, "path must bend around the obstacle" );
} );

test( "routeOrthogonal clears a stack of obstacles (the lines-through-boxes case)", () => {
    const boxes = [
        { x: 40, y: -100, x2: 60, y2: -60 },
        { x: 40, y: -20, x2: 60, y2: 20 },
        { x: 40, y: 60, x2: 60, y2: 100 },
    ];
    const pts = routeOrthogonal( { x: 50, y: -140 }, { x: 50, y: 140 }, boxes, 10 );
    assert.ok( isOrthogonal( pts ) );
    for ( const b of boxes ) {
        assert.equal( pathHitsRect( pts, b ), false, "must not pass through any box" );
    }
} );

test( "pathMidpoint returns the halfway point along the polyline", () => {
    assert.deepEqual( pathMidpoint( [ { x: 0, y: 0 }, { x: 100, y: 0 } ] ), { x: 50, y: 0 } );
    const mid = pathMidpoint( [ { x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 } ] );
    assert.deepEqual( mid, { x: 0, y: 100 } ); // halfway of 200 total is the corner
} );

test( "countIncomingConnectors tallies all transition targets", () => {
    const actions = [
        { Identifier: "a", Transitions: { NextAction: "c", Errors: [ { NextAction: "c" } ] } },
        { Identifier: "b", Transitions: { Conditions: [ { NextAction: "c" }, { NextAction: "d" } ] } },
    ];
    const counts = countIncomingConnectors( actions );
    assert.equal( counts.get( "c" ), 3 );
    assert.equal( counts.get( "d" ), 1 );
} );

test( "laneAssignmentOrder fills the middle lane first, then edges inward (n=5)", () => {
    assert.deepEqual( laneAssignmentOrder( 5 ), [ 2, 4, 0, 3, 1 ] ); // matches the requested ordering
    assert.deepEqual( laneAssignmentOrder( 1 ), [ 0 ] );             // single connector → centre
    assert.deepEqual( laneAssignmentOrder( 3 ), [ 1, 2, 0 ] );
    assert.equal( laneAssignmentOrder( 0 ).length, 0 );
} );

test( "pickLabelPoint puts the label in open space, not over an element", () => {
    // a path whose first segment runs in a clear gap and second hugs an element
    const elementOnRight = { x: 100, y: -50, x2: 200, y2: 50 };
    const path = [ { x: 50, y: -50 }, { x: 50, y: 50 }, { x: 100, y: 50 } ];
    const pt = pickLabelPoint( path, [ elementOnRight ] );
    // the clear vertical segment midpoint (50,0) wins over the segment touching the element
    assert.deepEqual( pt, { x: 50, y: 0 } );
} );

test( "clusterColumns groups near-equal x into columns (ignoring small jitter)", () => {
    const els = [
        { id: "a", x: 0, width: 220 }, { id: "b", x: 5, width: 220 },   // column 0 (jitter)
        { id: "c", x: 400, width: 220 }, { id: "d", x: 402, width: 220 }, // column 1
        { id: "e", x: 800, width: 220 },                                  // column 2
    ];
    const cols = clusterColumns( els, 80 );
    assert.equal( cols.length, 3 );
    assert.deepEqual( cols[ 0 ].ids.sort(), [ "a", "b" ] );
    assert.deepEqual( cols[ 1 ].ids.sort(), [ "c", "d" ] );
    assert.equal( cols[ 0 ].left, 0 );
    assert.equal( cols[ 0 ].right, 225 ); // max member x (5) + width (220)
} );

test( "computeColumnReflow widens a gap to fit many lanes, leaves roomy gaps alone", () => {
    const columns = [
        { left: 0, right: 220, ids: [ "src" ] },
        { left: 250, right: 470, ids: [ "t1" ] },   // gap 30 — too tight for many lanes
        { left: 1500, right: 1720, ids: [ "t2" ] }, // gap is already huge
    ];
    // 10 connectors src→t1 (column 0 → column 1) all cross gap 0
    const connectors = [];
    for ( let i = 0; i < 10; i++ ) connectors.push( { src: "src", tgt: "t1" } );
    connectors.push( { src: "t1", tgt: "t2" } ); // 1 connector across gap 1

    const newLeft = computeColumnReflow( columns, connectors, 20, 10 );
    // gap 0 needed = 10*20 + 2*10 = 220 > current 30 → expands
    assert.equal( newLeft[ 0 ], 0 );
    assert.equal( newLeft[ 1 ], 220 /*prevRight*/ + 220 /*needed gap*/ );
    // gap 1 needed = 1*20 + 20 = 40 < current huge gap → keep current spacing
    const prevRight = newLeft[ 1 ] + ( columns[ 1 ].right - columns[ 1 ].left );
    const currentGap1 = columns[ 2 ].left - columns[ 1 ].right;
    assert.equal( newLeft[ 2 ], prevRight + currentGap1 );
} );

test( "countOutgoingConnectors counts each branch leaving an element", () => {
    const actions = [
        { Identifier: "a", Transitions: { NextAction: "b",
            Conditions: [ { NextAction: "c" }, { NextAction: "d" }, { NextAction: null } ],
            Errors: [ { NextAction: "e" } ] } },
        { Identifier: "b", Transitions: { NextAction: "c" } },
        { Identifier: "z", Transitions: {} }, // terminal: no outgoing entry
    ];
    const counts = countOutgoingConnectors( actions );
    assert.equal( counts.get( "a" ), 4 ); // NextAction + 2 valid conditions + 1 error
    assert.equal( counts.get( "b" ), 1 );
    assert.equal( counts.has( "z" ), false );
} );

// ---- geometry helpers --------------------------------------------------------

test( "clampToEdge clamps to [lo,hi] and returns lo when hi < lo", () => {
    assert.equal( clampToEdge( 5, 0, 10 ), 5 );
    assert.equal( clampToEdge( -5, 0, 10 ), 0 );
    assert.equal( clampToEdge( 15, 0, 10 ), 10 );
    assert.equal( clampToEdge( 5, 10, 0 ), 10 ); // inverted range → lo
} );

test( "dedupePoints removes consecutive duplicate points", () => {
    const pts = [ { x:0,y:0 }, { x:0,y:0 }, { x:10,y:0 }, { x:10,y:0 }, { x:10,y:20 } ];
    assert.deepEqual( dedupePoints( pts ), [ { x:0,y:0 }, { x:10,y:0 }, { x:10,y:20 } ] );
} );

test( "dedupePoints preserves non-consecutive duplicates", () => {
    const pts = [ { x:0,y:0 }, { x:10,y:0 }, { x:0,y:0 } ];
    assert.deepEqual( dedupePoints( pts ), pts );
} );

test( "getRoundedRectPath contains four arcs when all corners rounded", () => {
    const d = getRoundedRectPath( 0, 0, 100, 50, { tl:6, tr:6, br:6, bl:6 } );
    assert.ok( d.startsWith( "M" ) && d.endsWith( "Z" ) );
    assert.equal( ( d.match( /A 6 6/g ) || [] ).length, 4 );
} );

test( "getRoundedRectPath only arcs the requested corners", () => {
    const d = getRoundedRectPath( 0, 0, 100, 50, { tl:6, tr:6, br:0, bl:0 } );
    assert.equal( ( d.match( /A 6 6/g ) || [] ).length, 2 ); // top corners only
} );

test( "segmentBlocked returns true iff a segment hits an obstacle", () => {
    const obstacles = [ { x: 40, y: -10, x2: 60, y2: 10 } ];
    assert.equal( segmentBlocked( { x:0,y:0 }, { x:100,y:0 }, obstacles ), true );
    assert.equal( segmentBlocked( { x:0,y:20 }, { x:100,y:20 }, obstacles ), false );
    assert.equal( segmentBlocked( { x:0,y:0 }, { x:100,y:0 }, [] ), false );
} );

test( "buildConnectorList: success edge omitted when a condition already targets NextAction", () => {
    const action = {
        Transitions: {
            NextAction: "t",
            Conditions: [ { NextAction: "t", Condition: { Operator: "Equals", Operands: [ "A" ] } } ],
        }
    };
    const list = buildConnectorList( action );
    assert.equal( list.length, 1 );
    assert.equal( list[ 0 ].nextAction, "t" );
    assert.equal( list[ 0 ].type, "Condition" );
    assert.equal( list[ 0 ].isSuccess, true );
} );

test( "buildConnectorList: success edge omitted when an error already targets NextAction", () => {
    const action = {
        Transitions: {
            NextAction: "err-target",
            Errors: [ { NextAction: "err-target", ErrorType: "NoMatchingError" } ],
        }
    };
    const list = buildConnectorList( action );
    assert.equal( list.length, 1 );
    assert.equal( list[ 0 ].type, "Error" );
    assert.equal( list[ 0 ].isSuccess, true );
} );

test( "buildConnectorList: success edge added when no condition/error targets NextAction", () => {
    const action = {
        Transitions: {
            NextAction: "ok",
            Conditions: [ { NextAction: "branch", Condition: { Operator: "Equals", Operands: [ "A" ] } } ],
        }
    };
    const list = buildConnectorList( action );
    assert.equal( list.length, 2 );
    const success = list.find( e => e.isSuccess && e.type === null );
    assert.ok( success, "explicit success edge expected" );
    assert.equal( success.nextAction, "ok" );
} );

test( "buildConnectorList: returns [] for missing or null Transitions", () => {
    assert.deepEqual( buildConnectorList( {} ), [] );
    assert.deepEqual( buildConnectorList( { Transitions: null } ), [] );
} );
