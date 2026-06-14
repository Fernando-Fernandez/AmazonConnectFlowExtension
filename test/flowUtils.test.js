"use strict";

const test = require( "node:test" );
const assert = require( "node:assert/strict" );

const {
    ACTION_TYPE_MAP,
    GPT_MODEL,
    MAX_DATA_CHARS,
    removePrefixes,
    getDescriptionOfStructure,
    getFullDescription,
    wordWrapTextIntoRows,
    buildChatCompletionPayload,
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
