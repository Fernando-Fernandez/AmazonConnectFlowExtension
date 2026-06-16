"use strict";

const test = require( "node:test" );
const assert = require( "node:assert/strict" );

const {
    ACTION_TYPE_MAP,
    GPT_MODEL,
    MAX_DATA_CHARS,
    PROVIDERS,
    QUICK_PROMPTS,
    removePrefixes,
    getDescriptionOfStructure,
    getFullDescription,
    wordWrapTextIntoRows,
    buildChatCompletionPayload,
    buildProviderRequest,
    parseProviderResponse,
    summarizeActions,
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

test( "buildChatCompletionPayload produces valid JSON for the current model", () => {
    const payload = buildChatCompletionPayload( { resultData: "some flow text", prompt: "Explain:" } );
    const parsed = JSON.parse( payload );
    assert.equal( parsed.model, GPT_MODEL );
    assert.equal( parsed.messages[ 0 ].role, "system" );
    assert.equal( parsed.messages[ 1 ].role, "user" );
    assert.ok( parsed.messages[ 1 ].content.startsWith( "Explain:" ) );
} );

test( "buildChatCompletionPayload preserves quotes, apostrophes, newlines and backslashes verbatim", () => {
    // regression guard for the old hand-built-JSON curly-quote corruption
    const resultData = 'Flow: "Main"\nText: it\'s fine\nPath: C:\\temp';
    const payload = buildChatCompletionPayload( { resultData, prompt: "Explain:" } );
    const content = JSON.parse( payload ).messages[ 1 ].content;
    assert.ok( content.includes( '"Main"' ) );
    assert.ok( content.includes( "it's fine" ) );
    assert.ok( content.includes( "C:\\temp" ) );
    // make sure no curly substitution leaked in
    assert.ok( ! content.includes( "“" ) && ! content.includes( "‘" ) );
} );

test( "buildChatCompletionPayload truncates oversized flow data", () => {
    const prompt = "Explain:";
    const resultData = "x".repeat( MAX_DATA_CHARS + 500 );
    const content = JSON.parse( buildChatCompletionPayload( { resultData, prompt } ) ).messages[ 1 ].content;
    assert.equal( content.length, prompt.length + 1 + MAX_DATA_CHARS );
} );

test( "PROVIDERS lists the four supported providers with default models", () => {
    assert.deepEqual( Object.keys( PROVIDERS ).sort(), [ "anthropic", "gemini", "ollama", "openai" ] );
    assert.equal( PROVIDERS.anthropic.defaultModel, "claude-opus-4-8" );
    assert.equal( PROVIDERS.ollama.needsKey, false );
    assert.ok( PROVIDERS.openai.models.includes( "gpt-4o-mini" ) );
} );

test( "buildProviderRequest builds a valid OpenAI request", () => {
    const req = buildProviderRequest( { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-x", resultData: "flow text", prompt: "Explain:" } );
    assert.equal( req.url, "https://api.openai.com/v1/chat/completions" );
    assert.equal( req.headers.Authorization, "Bearer sk-x" );
    const body = JSON.parse( req.body );
    assert.equal( body.model, "gpt-4o-mini" );
    assert.equal( body.messages[ 1 ].content, "Explain: flow text" );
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
    const gem = buildProviderRequest( { provider: "gemini", model: "gemini-1.5-flash", apiKey: "g-key", resultData: "f", prompt: "P:" } );
    assert.ok( gem.url.includes( "gemini-1.5-flash:generateContent" ) );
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

test( "OpenAI provider lists the latest gpt-4.1 models", () => {
    assert.equal( PROVIDERS.openai.defaultModel, "gpt-4.1-mini" );
    for ( const m of [ "gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano" ] ) {
        assert.ok( PROVIDERS.openai.models.includes( m ), `missing model: ${ m }` );
    }
} );
