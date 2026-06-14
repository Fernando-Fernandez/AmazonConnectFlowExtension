// Pure, DOM-free helpers shared by the popup and exercised by the unit tests.
//
// This file is loaded two ways:
//   - in the browser, as a plain <script> before popup.js, where it attaches
//     its exports to the global object so popup.js can call them by name;
//   - in Node (the test runner), via require(), where it returns the same
//     exports through module.exports.
( function( root, factory ) {
    const api = factory();
    if( typeof module === "object" && module.exports ) {
        module.exports = api;
    } else {
        Object.assign( root, api );
    }
}( typeof self !== "undefined" ? self : globalThis, function() {
    "use strict";

    // maps Amazon Connect action types to the labels shown in the diagram/table
    const ACTION_TYPE_MAP = new Map( [
        [ 'MessageParticipantIteratively', 'Loop Prompt' ],
        [ 'GetParticipantInput', 'Get Customer Input' ],
        [ 'UpdateContactCallbackNumber', 'Set Callback Number' ],
        [ 'CreateCallbackContact', 'Set Callback Number' ],
        [ 'MessageParticipant', 'Play' ],
        [ 'DisconnectParticipant', 'Disconnect' ],
        [ 'EndFlowExecution', 'END FLOW' ],
        [ 'Compare', 'Check contact attributes' ],
        [ 'InvokeLambdaFunction', 'Invoke AWS Lambda' ],
        [ 'TransferToFlow', 'Transfer to Flow' ],
        [ 'UpdateContactAttributes', 'Set contact attributes' ],
        [ 'UpdateContactTargetQueue', 'Set working queue' ],
        [ 'UpdateContactRoutingBehavior', 'Change routing priority/age' ],
        [ 'TransferContactToQueue', 'Transfer to queue' ],
        [ 'InvokeFlowModule', 'Invoke module' ],
        [ 'UpdateFlowLoggingBehavior', 'Set logging behavior' ],
        [ 'UpdateContactTextToSpeechVoice', 'Set voice' ],
        [ 'TransferParticipantToThirdParty', 'Transfer to phone number' ],
    ] );

    // OpenAI request configuration. A single current model replaces the former
    // gpt-3.5-turbo / gpt-3.5-turbo-16k pair: gpt-4o-mini has a 128k-token
    // context window, so the byte-count model switch is no longer needed.
    const GPT_MODEL = "gpt-4o-mini";
    const GPT_SYSTEM_PROMPT = "You are an expert at troubleshooting and explaining Amazon Connect flows.";
    // generous safety cap so a pathological flow cannot produce a runaway payload
    const MAX_DATA_CHARS = 100000;
    const GPT_DEFAULTS = {
        temperature: 0.3,
        top_p: 0.2,
        max_tokens: 900,
        frequency_penalty: 0,
        presence_penalty: 0,
    };

    function removePrefixes( value ) {
        // values are usually strings, but Connect parameters can also hold
        // numbers/booleans; coerce so .replaceAll never throws (the value is
        // still shown, e.g. 3 -> "3", rather than crashing the diagram)
        return String( value ).replaceAll( /\$\.(Attributes|External|Lex)?\.?/g, ' ' );
    }

    function getDescriptionOfStructure( attribute, value ) {
        // expose the values in data structure as plainly as possible
        let description = '';
        for( let innerAttribute in value ) {
            let innerValue = value[ innerAttribute ];
            if( typeof innerValue === 'object' ) {
                innerValue = JSON.stringify( innerValue );
            }
            innerValue = removePrefixes( innerValue );
            description = description + ` | ${attribute}: ${innerAttribute}: ${innerValue}`;
        }
        return description;
    }

    function getFullDescription( action ) {
        let description = '';

        description += action.Parameters?.Text ?? "";
        for( let attribute in action.Parameters ) {
            description = ( description ?? '' );
            // add each attribute and value
            if( action.Parameters[ attribute ] == action.Parameters?.Text ) {
                let value = action.Parameters[ attribute ];
                value = removePrefixes( value );
                description += `${attribute}: ${value}`;
            } else {
                // check if value is another object
                let value = action.Parameters[ attribute ];
                if( typeof value === 'object' ) {
                    if( Array.isArray( value ) ) {
                        value.forEach( innerValue => {
                            description += getDescriptionOfStructure( attribute, innerValue );
                        } );
                    } else {
                        description += getDescriptionOfStructure( attribute, value );
                    }
                } else {
                    value = removePrefixes( value );
                    description += ` | ${attribute}: ${value}`;
                }
            }
        }
        return description;
    }

    function wordWrapTextIntoRows( text, wordWrapLimit ) {
        let wordArray = text.split( " " );

        // check if any of the words are too long and need to be split anyway
        let wordIndex = 0;
        while( wordIndex < wordArray.length ) {
            let word = wordArray[ wordIndex ];
            if( word == "Equals" ) {
                word = "=";
                wordArray[ wordIndex ] = word;
            }
            if( word == "NoMatchingCondition" ) {
                word = "No match";
                wordArray[ wordIndex ] = word;
            }
            if( word == "NoMatchingError" ) {
                word = "No match error";
                wordArray[ wordIndex ] = word;
            }
            if( word.length >= wordWrapLimit ) {
                // split word in 2 parts
                let word1stPart = word.substring( 0, wordWrapLimit ).trim();
                let word2ndPart = word.substring( wordWrapLimit );
                // change the array element where the word was found
                wordArray[ wordIndex ] = word1stPart;
                // add the word 2nd part
                wordArray.splice( wordIndex + 1, 0, word2ndPart );
            }

            wordIndex ++;
        }

        // build rows with the words up to the limit
        let returnWordArray = [];
        wordIndex = 0;
        let currentRow = "";
        while( wordIndex < wordArray.length ) {
            // detect line break marker
            if( wordArray[ wordIndex ] == "|" ) {
                // finish current row and get the next word
                if( currentRow.trim() !== "" ) {
                    returnWordArray.push( currentRow.trim() );
                }
                currentRow = "";
                wordIndex ++;
                continue;
            }

            currentRow = currentRow.trim();

            // check if current row is still under the limit
            if( currentRow.length + 1 + wordArray[ wordIndex ].length < wordWrapLimit ) {
                // continue adding the next word
                currentRow = currentRow + " " + wordArray[ wordIndex ];
                wordIndex ++;
                continue;
            }

            // current row is complete, store it and get the next word
            returnWordArray.push( currentRow );

            currentRow = wordArray[ wordIndex ];
            wordIndex ++;
        }

        if( currentRow != "" ) {
            returnWordArray.push( currentRow.trim() );
        }

        return returnWordArray;
    }

    // builds the OpenAI chat-completions request body. Using JSON.stringify (not
    // string concatenation) means the flow text is escaped correctly and reaches
    // the model verbatim.
    function buildChatCompletionPayload( { resultData, prompt, model = GPT_MODEL,
            systemPrompt = GPT_SYSTEM_PROMPT, options = {} } ) {
        // collapse runs of whitespace; JSON.stringify handles all escaping
        let data = resultData.replaceAll( '\t', ' ' ).replaceAll( '   ', ' ' );
        if( data.length > MAX_DATA_CHARS ) {
            data = data.substring( 0, MAX_DATA_CHARS );
        }

        const params = { ...GPT_DEFAULTS, ...options };
        return JSON.stringify( {
            model,
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: `${prompt} ${data}` }
            ],
            temperature: params.temperature,
            max_tokens: params.max_tokens,
            top_p: params.top_p,
            frequency_penalty: params.frequency_penalty,
            presence_penalty: params.presence_penalty
        } );
    }

    return {
        ACTION_TYPE_MAP,
        GPT_MODEL,
        GPT_SYSTEM_PROMPT,
        MAX_DATA_CHARS,
        GPT_DEFAULTS,
        removePrefixes,
        getDescriptionOfStructure,
        getFullDescription,
        wordWrapTextIntoRows,
        buildChatCompletionPayload,
    };
} ) );
