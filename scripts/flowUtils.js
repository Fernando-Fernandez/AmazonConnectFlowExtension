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

    // one-click prompts shown as buttons in the AI panel. The flow definition
    // table is appended after the prompt text, so each ends by pointing at it.
    const QUICK_PROMPTS = [
        {
            id: "explain",
            label: "Explain",
            prompt: "Please examine the Amazon Connect contact flow described below, "
                + "say what the entire flow's purpose seems to be, list the possible outcomes of this flow, "
                + "identify decision-making elements then make improvement suggestions for any potential "
                + "issues you identify.",
        },
        {
            id: "summarize",
            label: "Summarize",
            prompt: "In one short paragraph, summarize what this Amazon Connect contact flow does in plain "
                + "language for a non-technical reader. The flow is described below.",
        },
        {
            id: "audit",
            label: "Audit issues",
            prompt: "Audit this Amazon Connect contact flow for problems: dead-end blocks with no Disconnect, "
                + "branches with no error handling, unreachable blocks, possible infinite loops, and hardcoded "
                + "values. List each issue with its element id and a recommended fix. The flow is described below.",
        },
        {
            id: "journey",
            label: "Customer journey",
            prompt: "Describe the caller's experience through this Amazon Connect contact flow step by step, "
                + "from entry to each possible ending, as a numbered journey. The flow is described below.",
        },
        {
            id: "endings",
            label: "List endings",
            prompt: "List every way this Amazon Connect contact flow can terminate (disconnect, transfer to "
                + "queue/flow/phone number, callback, end flow) and the conditions that lead to each. The flow "
                + "is described below.",
        },
        {
            id: "decisions",
            label: "Decisions",
            prompt: "List every decision point (Check contact attributes / Get customer input) in this Amazon "
                + "Connect contact flow and explain what each branch or condition does and where it leads. The "
                + "flow is described below.",
        },
    ];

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

    // collapses whitespace and caps the flow text to a safe size
    function prepareFlowData( resultData ) {
        let data = resultData.replaceAll( '\t', ' ' ).replaceAll( '   ', ' ' );
        if( data.length > MAX_DATA_CHARS ) {
            data = data.substring( 0, MAX_DATA_CHARS );
        }
        return data;
    }

    // Supported AI providers. Each is called directly from the browser with the
    // user's own key (Ollama runs locally and needs none). Models are editable
    // here; the popup exposes them in a dropdown.
    const PROVIDERS = {
        openai: {
            label: "OpenAI (GPT)",
            needsKey: true,
            keyLabel: "OpenAI API key",
            defaultModel: "gpt-4.1-mini",
            models: [ "gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o", "gpt-4o-mini" ],
        },
        anthropic: {
            label: "Anthropic (Claude)",
            needsKey: true,
            keyLabel: "Anthropic API key",
            defaultModel: "claude-opus-4-8",
            models: [ "claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5" ],
        },
        gemini: {
            label: "Google (Gemini)",
            needsKey: true,
            keyLabel: "Google AI API key",
            defaultModel: "gemini-1.5-flash",
            models: [ "gemini-1.5-flash", "gemini-1.5-pro", "gemini-2.0-flash" ],
        },
        ollama: {
            label: "Ollama (local)",
            needsKey: false,
            keyLabel: "",
            defaultModel: "llama3.1",
            models: [ "llama3.1", "llama3.2", "mistral", "qwen2.5" ],
        },
    };

    // builds the HTTP request ({ url, headers, body }) for the chosen provider.
    // Bodies are built with JSON.stringify so the flow text is escaped correctly
    // and reaches the model verbatim.
    function buildProviderRequest( { provider, model, apiKey, resultData, prompt,
            systemPrompt = GPT_SYSTEM_PROMPT } ) {
        const data = prepareFlowData( resultData );
        const userContent = `${prompt} ${data}`;

        switch( provider ) {
            case "openai":
                return {
                    url: "https://api.openai.com/v1/chat/completions",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${apiKey}`,
                    },
                    body: JSON.stringify( {
                        model,
                        messages: [
                            { role: "system", content: systemPrompt },
                            { role: "user", content: userContent },
                        ],
                        max_tokens: GPT_DEFAULTS.max_tokens,
                        temperature: GPT_DEFAULTS.temperature,
                        top_p: GPT_DEFAULTS.top_p,
                    } ),
                };
            case "anthropic":
                return {
                    url: "https://api.anthropic.com/v1/messages",
                    headers: {
                        "Content-Type": "application/json",
                        "x-api-key": apiKey,
                        "anthropic-version": "2023-06-01",
                        // opt in to calling the API directly from a browser
                        "anthropic-dangerous-direct-browser-access": "true",
                    },
                    // current Claude models reject temperature/top_p; system is a
                    // top-level field, not a message
                    body: JSON.stringify( {
                        model,
                        max_tokens: GPT_DEFAULTS.max_tokens,
                        system: systemPrompt,
                        messages: [ { role: "user", content: userContent } ],
                    } ),
                };
            case "gemini":
                return {
                    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
                    headers: {
                        "Content-Type": "application/json",
                        "x-goog-api-key": apiKey,
                    },
                    body: JSON.stringify( {
                        systemInstruction: { parts: [ { text: systemPrompt } ] },
                        contents: [ { role: "user", parts: [ { text: userContent } ] } ],
                        generationConfig: {
                            maxOutputTokens: GPT_DEFAULTS.max_tokens,
                            temperature: GPT_DEFAULTS.temperature,
                        },
                    } ),
                };
            case "ollama":
                return {
                    url: "http://localhost:11434/api/chat",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify( {
                        model,
                        messages: [
                            { role: "system", content: systemPrompt },
                            { role: "user", content: userContent },
                        ],
                        stream: false,
                    } ),
                };
            default:
                throw new Error( `Unknown provider: ${provider}` );
        }
    }

    // extracts { text } or { error } from a provider's parsed JSON response
    function parseProviderResponse( provider, json ) {
        const error = json?.error?.message
            ?? ( typeof json?.error === "string" ? json.error : undefined );
        if( error ) {
            return { error };
        }

        let text;
        switch( provider ) {
            case "openai":
                text = json?.choices?.[ 0 ]?.message?.content;
                break;
            case "anthropic":
                text = Array.isArray( json?.content )
                    ? json.content.map( b => b?.text ?? "" ).join( "" )
                    : undefined;
                break;
            case "gemini":
                text = json?.candidates?.[ 0 ]?.content?.parts
                    ?.map( p => p?.text ?? "" ).join( "" );
                break;
            case "ollama":
                text = json?.message?.content;
                break;
        }
        return { text };
    }

    // summarizes a flow's actions for the left-hand summary column
    function summarizeActions( actions ) {
        const list = actions || [];
        const typeCounts = {};
        let transitionCount = 0;
        for( const action of list ) {
            const label = ACTION_TYPE_MAP.get( action.Type ) ?? action.Type;
            typeCounts[ label ] = ( typeCounts[ label ] || 0 ) + 1;
            const transitions = action.Transitions || {};
            if( transitions.NextAction ) {
                transitionCount++;
            }
            if( Array.isArray( transitions.Conditions ) ) {
                transitionCount += transitions.Conditions.length;
            }
            if( Array.isArray( transitions.Errors ) ) {
                transitionCount += transitions.Errors.length;
            }
        }
        return { actionCount: list.length, transitionCount, typeCounts };
    }

    // builds the OpenAI chat-completions request body. Using JSON.stringify (not
    // string concatenation) means the flow text is escaped correctly and reaches
    // the model verbatim.
    function buildChatCompletionPayload( { resultData, prompt, model = GPT_MODEL,
            systemPrompt = GPT_SYSTEM_PROMPT, options = {} } ) {
        const data = prepareFlowData( resultData );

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
    };
} ) );
