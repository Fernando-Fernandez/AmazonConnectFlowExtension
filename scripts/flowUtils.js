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

    // shared AI request configuration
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

    // builds an { arn: friendlyName } map from an action's metadata. Connect
    // stores the name the designer displays (Lambda / module / prompt / queue /
    // etc.) in ActionMetadata, so names resolve offline with no API call.
    // The popup passes the merged action; the linter passes the metadata entry.
    function arnNameMap( action, meta ) {
        meta = meta || action;
        const map = {};
        const metaParams = meta?.parameters;
        if( metaParams && typeof metaParams === 'object' ) {
            for( const key in metaParams ) {
                const displayName = metaParams[ key ]?.displayName;
                const arnValue = action.Parameters?.[ key ];
                if( displayName && typeof arnValue === 'string' ) {
                    map[ arnValue ] = displayName;
                }
            }
        }
        // prompts: each audio clip pairs an ARN id with readable text
        if( Array.isArray( meta?.audio ) ) {
            for( const clip of meta.audio ) {
                if( clip?.id && clip?.text ) {
                    map[ clip.id ] = clip.text;
                }
            }
        }
        // module invocation stores the invoked module's name
        if( meta?.contactFlowModuleName && action.Parameters?.FlowModuleId ) {
            map[ action.Parameters.FlowModuleId ] = meta.contactFlowModuleName;
        }
        return map;
    }

    // prefers a metadata display name for an ARN, then a name derived from the
    // ARN string itself, then the raw value
    function friendlyArn( value, arnMap ) {
        if( typeof value !== 'string' ) {
            return value;
        }
        if( arnMap && arnMap[ value ] ) {
            return arnMap[ value ];
        }
        if( value.startsWith( 'arn:aws' ) ) {
            return humanizeArn( value );
        }
        return value;
    }

    function getDescriptionOfStructure( attribute, value, arnMap ) {
        // expose the values in data structure as plainly as possible
        let description = '';
        for( let innerAttribute in value ) {
            let innerValue = value[ innerAttribute ];
            if( typeof innerValue === 'object' ) {
                innerValue = JSON.stringify( innerValue );
            }
            innerValue = removePrefixes( friendlyArn( innerValue, arnMap ) );
            description = description + ` | ${attribute}: ${innerAttribute}: ${innerValue}`;
        }
        return description;
    }

    function getFullDescription( action ) {
        const arnMap = arnNameMap( action );
        let description = '';

        description += action.Parameters?.Text ?? "";
        for( let attribute in action.Parameters ) {
            description = ( description ?? '' );
            // add each attribute and value
            if( action.Parameters[ attribute ] == action.Parameters?.Text ) {
                let value = action.Parameters[ attribute ];
                value = removePrefixes( friendlyArn( value, arnMap ) );
                description += `${attribute}: ${value}`;
            } else {
                // check if value is another object
                let value = action.Parameters[ attribute ];
                if( typeof value === 'object' ) {
                    if( Array.isArray( value ) ) {
                        value.forEach( innerValue => {
                            description += getDescriptionOfStructure( attribute, innerValue, arnMap );
                        } );
                    } else {
                        description += getDescriptionOfStructure( attribute, value, arnMap );
                    }
                } else {
                    value = removePrefixes( friendlyArn( value, arnMap ) );
                    description += ` | ${attribute}: ${value}`;
                }
            }
        }
        return description;
    }

    // summarizes a block's branch conditions (operator + value) so a diagram
    // element can show what it compares against — e.g. a Check-contact-attributes
    // block, whose comparison values otherwise appear only on the outgoing arrows
    function getConditionSummary( action ) {
        const conditions = action.Transitions?.Conditions;
        if( ! Array.isArray( conditions ) || conditions.length === 0 ) {
            return '';
        }
        const labels = [];
        for( const condition of conditions ) {
            const operator = condition.Condition?.Operator ?? '';
            const operands = condition.Condition?.Operands;
            const value = Array.isArray( operands ) ? operands.join( ', ' ) : ( operands ?? '' );
            const text = `${ operator } ${ value }`.trim();
            if( text ) {
                labels.push( text );
            }
        }
        return labels.join( ' | ' );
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
            defaultModel: "gpt-5.4-mini",
            models: [ "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-4.1", "gpt-4.1-mini" ],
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
            defaultModel: "gemini-2.5-flash",
            models: [ "gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash" ],
        },
        ollama: {
            label: "Ollama (local)",
            needsKey: false,
            keyLabel: "",
            defaultModel: "llama3.1",
            models: [ "llama3.1", "llama3.2:1b", "gemma", "llama3.2", "mistral", "qwen2.5" ],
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
                // GPT-5 models require max_completion_tokens (not max_tokens) and
                // reject temperature/top_p; omitting them keeps the request valid
                // across both the GPT-5 and GPT-4.1 families on chat completions.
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
                        max_completion_tokens: GPT_DEFAULTS.max_tokens,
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

    // ---- Flow linter ---------------------------------------------------------

    // action types that legitimately end a flow (no outgoing path expected)
    // contact-flow terminals plus the module terminal (EndFlowModuleExecution),
    // so a valid module ending isn't flagged as a dead-end / missing terminal
    const TERMINAL_TYPES = new Set( [
        "DisconnectParticipant", "EndFlowExecution", "EndFlowModuleExecution",
    ] );
    // types that hand control elsewhere, so "no outgoing path" is acceptable
    const TRANSFER_TYPES = new Set( [
        "TransferToFlow", "TransferContactToQueue", "TransferParticipantToThirdParty",
    ] );
    // types that call external systems and should wire an error branch
    const FALLIBLE_TYPES = new Set( [
        "InvokeLambdaFunction", "GetParticipantInput", "TransferContactToQueue",
        "TransferToFlow", "InvokeFlowModule", "CreateCallbackContact", "UpdateContactTargetQueue",
    ] );

    // turns an ARN into a readable label where the name is derivable from the ARN
    // itself (Lambda function names are embedded; Connect/Lex resources expose
    // only an id without an API call)
    function humanizeArn( arn ) {
        if( typeof arn !== "string" || ! arn.startsWith( "arn:aws" ) ) {
            return arn;
        }
        const lambda = arn.match( /:function:([^:]+)/ );
        if( lambda ) {
            return `Lambda "${ lambda[ 1 ] }"`;
        }
        const connect = arn.match( /:instance\/[^/]+\/([^/]+)\/([^/\s]+)/ );
        if( connect ) {
            return `${ connect[ 1 ] } ${ connect[ 2 ].slice( 0, 8 ) }…`;
        }
        const lex = arn.match( /:bot-alias\/([^/\s]+)/ );
        if( lex ) {
            return `Lex bot ${ lex[ 1 ] }`;
        }
        return arn;
    }

    // collects every outgoing transition target for an action
    function getOutgoingTransitions( action ) {
        const transitions = action.Transitions || {};
        const out = [];
        if( transitions.NextAction ) {
            out.push( { target: transitions.NextAction, kind: "next" } );
        }
        ( transitions.Conditions || [] ).forEach( c =>
            out.push( { target: c.NextAction, kind: "condition" } ) );
        ( transitions.Errors || [] ).forEach( e =>
            out.push( { target: e.NextAction, kind: "error", errorType: e.ErrorType } ) );
        return out;
    }

    // finds literal ARNs anywhere in an action's parameters
    function findArns( params ) {
        const arns = [];
        const visit = ( value ) => {
            if( typeof value === "string" ) {
                const matches = value.match( /arn:aws[a-z-]*:[^\s"']+/g );
                if( matches ) {
                    arns.push( ...matches );
                }
            } else if( Array.isArray( value ) ) {
                value.forEach( visit );
            } else if( value && typeof value === "object" ) {
                Object.values( value ).forEach( visit );
            }
        };
        visit( params || {} );
        return [ ...new Set( arns ) ];
    }

    // detects cycles in the transition graph via DFS (returns unique cycles)
    function findCycles( byId ) {
        const WHITE = 0, GRAY = 1, BLACK = 2;
        const color = new Map();
        for( const id of byId.keys() ) {
            color.set( id, WHITE );
        }
        const cycles = [];
        const seen = new Set();
        const stack = [];

        const dfs = ( id ) => {
            color.set( id, GRAY );
            stack.push( id );
            for( const { target } of getOutgoingTransitions( byId.get( id ) ) ) {
                if( ! target || ! byId.has( target ) ) {
                    continue;
                }
                if( color.get( target ) === GRAY ) {
                    const cycle = stack.slice( stack.indexOf( target ) );
                    const key = [ ...cycle ].sort().join( "," );
                    if( ! seen.has( key ) ) {
                        seen.add( key );
                        cycles.push( cycle );
                    }
                } else if( color.get( target ) === WHITE ) {
                    dfs( target );
                }
            }
            stack.pop();
            color.set( id, BLACK );
        };

        for( const id of byId.keys() ) {
            if( color.get( id ) === WHITE ) {
                dfs( id );
            }
        }
        return cycles;
    }

    // statically validates a flow, returning findings: { id, type, severity, code, message }
    function lintFlow( contactFlowContent ) {
        const findings = [];
        const actions = contactFlowContent?.Actions || [];
        const startId = contactFlowContent?.StartAction;
        const byId = new Map( actions.map( a => [ a.Identifier, a ] ) );
        const labelOf = ( action ) => ACTION_TYPE_MAP.get( action.Type ) ?? action.Type;

        // reachability: breadth-first walk from the start action
        const reachable = new Set();
        if( startId && byId.has( startId ) ) {
            const queue = [ startId ];
            reachable.add( startId );
            while( queue.length ) {
                const action = byId.get( queue.shift() );
                for( const { target } of getOutgoingTransitions( action ) ) {
                    if( target && byId.has( target ) && ! reachable.has( target ) ) {
                        reachable.add( target );
                        queue.push( target );
                    }
                }
            }
        }

        for( const action of actions ) {
            const label = labelOf( action );
            const outgoing = getOutgoingTransitions( action );

            if( startId && ! reachable.has( action.Identifier ) ) {
                findings.push( { id: action.Identifier, type: label, severity: "warning",
                    code: "unreachable", message: `${ label } is unreachable from the start of the flow.` } );
            }

            for( const o of outgoing ) {
                if( ! o.target ) {
                    const branch = o.kind === "error" ? ( o.errorType || "error" ) : o.kind;
                    findings.push( { id: action.Identifier, type: label, severity: "error",
                        code: "unconnected-branch", message: `${ label } has an unconnected ${ branch } branch.` } );
                } else if( ! byId.has( o.target ) ) {
                    findings.push( { id: action.Identifier, type: label, severity: "error",
                        code: "dangling-branch", message: `${ label } points to a missing element.` } );
                }
            }

            if( outgoing.length === 0 && ! TERMINAL_TYPES.has( action.Type ) && ! TRANSFER_TYPES.has( action.Type ) ) {
                findings.push( { id: action.Identifier, type: label, severity: "warning",
                    code: "dead-end", message: `${ label } has no outgoing path and is not a Disconnect/End block.` } );
            }

            if( FALLIBLE_TYPES.has( action.Type ) ) {
                const hasErrorBranch = ( action.Transitions?.Errors || [] ).some( e => e.NextAction );
                if( ! hasErrorBranch ) {
                    findings.push( { id: action.Identifier, type: label, severity: "warning",
                        code: "missing-error-handler", message: `${ label } has no error branch; failures will fall through.` } );
                }
            }

            const arns = findArns( action.Parameters );
            if( arns.length ) {
                const meta = contactFlowContent?.Metadata?.ActionMetadata?.[ action.Identifier ];
                const arnMap = arnNameMap( action, meta );
                findings.push( { id: action.Identifier, type: label, severity: "info", code: "hardcoded-arn",
                    message: `${ label } references ${ friendlyArn( arns[ 0 ], arnMap ) }${ arns.length > 1 ? `, +${ arns.length - 1 } more` : "" } (hardcoded ARN) — ties the flow to one account/region.` } );
            }
        }

        for( const cycle of findCycles( byId ) ) {
            const labels = cycle.map( id => labelOf( byId.get( id ) ) ).join( " → " );
            findings.push( { id: cycle[ 0 ], type: labelOf( byId.get( cycle[ 0 ] ) ), severity: "info",
                code: "loop", message: `Loop detected (${ labels }) — confirm it has an exit condition.` } );
        }

        if( actions.length && ! actions.some( a => TERMINAL_TYPES.has( a.Type ) ) ) {
            findings.push( { id: null, type: "Flow", severity: "warning", code: "no-terminal",
                message: "Flow has no Disconnect or End block." } );
        }

        return findings;
    }

    // assembles a self-contained Markdown document for a flow: title, summary,
    // validation findings, AI summary (if any), the element table, and the
    // diagram (inline SVG, if the diagram has been rendered)
    function buildMarkdownDoc( { flowName, flowDescription, contactFlowContent,
            mdTable, aiSummary, svgMarkup } = {} ) {
        const lines = [];
        lines.push( `# ${ flowName || "Amazon Connect flow" }` );
        lines.push( "" );
        if( flowDescription ) {
            lines.push( `> ${ flowDescription }` );
            lines.push( "" );
        }
        lines.push( `_Generated by the Amazon Connect Flow Extension._` );
        lines.push( "" );

        // Summary
        const summary = summarizeActions( contactFlowContent?.Actions );
        lines.push( "## Summary" );
        lines.push( "" );
        lines.push( `- **Blocks:** ${ summary.actionCount }` );
        lines.push( `- **Branches:** ${ summary.transitionCount }` );
        lines.push( `- **Element types:** ${ Object.keys( summary.typeCounts ).length }` );
        lines.push( "" );
        const typeRows = Object.entries( summary.typeCounts ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] );
        if( typeRows.length ) {
            lines.push( "| Type | Count |" );
            lines.push( "| --- | --- |" );
            for( const [ type, count ] of typeRows ) {
                lines.push( `| ${ type } | ${ count } |` );
            }
            lines.push( "" );
        }

        // Validation
        const findings = lintFlow( contactFlowContent );
        lines.push( "## Validation" );
        lines.push( "" );
        if( ! findings.length ) {
            lines.push( "No validation issues found." );
        } else {
            const rank = { error: 0, warning: 1, info: 2 };
            findings.slice().sort( ( a, b ) => rank[ a.severity ] - rank[ b.severity ] )
                .forEach( f => lines.push( `- **${ f.severity }:** ${ f.message }` ) );
        }
        lines.push( "" );

        // AI summary (optional)
        if( aiSummary ) {
            lines.push( "## AI summary" );
            lines.push( "" );
            lines.push( aiSummary.trim() );
            lines.push( "" );
        }

        // Element table (mdTable already carries a name/description preamble; keep
        // only the table portion to avoid duplicating the title)
        if( mdTable ) {
            const tableStart = mdTable.indexOf( "|" );
            const table = tableStart >= 0 ? mdTable.slice( tableStart ) : mdTable;
            lines.push( "## Elements" );
            lines.push( "" );
            lines.push( table.trim() );
            lines.push( "" );
        }

        // Diagram (inline SVG renders in local Markdown viewers; GitHub strips it)
        if( svgMarkup ) {
            lines.push( "## Diagram" );
            lines.push( "" );
            lines.push( svgMarkup.trim() );
            lines.push( "" );
        }

        return lines.join( "\n" );
    }

    // ---- Orthogonal connector router ----------------------------------------

    // true if an axis-aligned segment passes through a rectangle's interior
    // (edges/grazing don't count, so routing along a clearance track is allowed)
    function segmentCrossesRect( ax, ay, bx, by, rect ) {
        if( ax === bx ) { // vertical
            if( ax <= rect.x || ax >= rect.x2 ) {
                return false;
            }
            const lo = Math.min( ay, by ), hi = Math.max( ay, by );
            return lo < rect.y2 && hi > rect.y;
        }
        if( ay === by ) { // horizontal
            if( ay <= rect.y || ay >= rect.y2 ) {
                return false;
            }
            const lo = Math.min( ax, bx ), hi = Math.max( ax, bx );
            return lo < rect.x2 && hi > rect.x;
        }
        return true; // diagonal — treat as blocked (shouldn't occur)
    }

    function makeMinHeap() {
        const a = [];
        const swap = ( i, j ) => { const t = a[ i ]; a[ i ] = a[ j ]; a[ j ] = t; };
        const up = ( i ) => { while( i > 0 ) { const p = ( i - 1 ) >> 1; if( a[ p ].cost <= a[ i ].cost ) break; swap( p, i ); i = p; } };
        const down = ( i ) => { const n = a.length; for( ;; ) { let l = 2 * i + 1, r = l + 1, m = i; if( l < n && a[ l ].cost < a[ m ].cost ) m = l; if( r < n && a[ r ].cost < a[ m ].cost ) m = r; if( m === i ) break; swap( m, i ); i = m; } };
        return {
            push: ( x ) => { a.push( x ); up( a.length - 1 ); },
            pop: () => { const top = a[ 0 ]; const last = a.pop(); if( a.length ) { a[ 0 ] = last; down( 0 ); } return top; },
            get size() { return a.length; },
        };
    }

    // routes an orthogonal path from start to end avoiding the obstacle rects, on
    // a sparse grid built from the endpoints and each obstacle's edges ±clearance.
    // Dijkstra with a turn penalty prefers straight runs. Returns a point array
    // (collinear points merged); falls back to an L-route if no grid path exists.
    function routeOrthogonal( start, end, obstacles, clearance ) {
        clearance = clearance == null ? 12 : clearance;
        obstacles = obstacles || [];
        const xsSet = new Set( [ start.x, end.x ] );
        const ysSet = new Set( [ start.y, end.y ] );
        for( const r of obstacles ) {
            xsSet.add( r.x - clearance ); xsSet.add( r.x2 + clearance );
            ysSet.add( r.y - clearance ); ysSet.add( r.y2 + clearance );
        }
        const xs = [ ...xsSet ].sort( ( a, b ) => a - b );
        const ys = [ ...ysSet ].sort( ( a, b ) => a - b );
        const xIndex = new Map( xs.map( ( v, i ) => [ v, i ] ) );
        const yIndex = new Map( ys.map( ( v, i ) => [ v, i ] ) );

        const blocked = ( ax, ay, bx, by ) => {
            for( const r of obstacles ) {
                if( segmentCrossesRect( ax, ay, bx, by, r ) ) return true;
            }
            return false;
        };

        const TURN_PENALTY = 30;
        const startIx = xIndex.get( start.x ), startIy = yIndex.get( start.y );
        const endIx = xIndex.get( end.x ), endIy = yIndex.get( end.y );

        const dist = new Map();
        const prev = new Map();
        const startState = `${ startIx },${ startIy },s`;
        dist.set( startState, 0 );
        const heap = makeMinHeap();
        heap.push( { ix: startIx, iy: startIy, axis: 's', cost: 0, state: startState } );

        let endState = null;
        while( heap.size ) {
            const cur = heap.pop();
            if( cur.cost > ( dist.get( cur.state ) ?? Infinity ) ) continue;
            if( cur.ix === endIx && cur.iy === endIy ) { endState = cur.state; break; }
            const cx = xs[ cur.ix ], cy = ys[ cur.iy ];
            const moves = [
                { nix: cur.ix - 1, niy: cur.iy, axis: 'h' },
                { nix: cur.ix + 1, niy: cur.iy, axis: 'h' },
                { nix: cur.ix, niy: cur.iy - 1, axis: 'v' },
                { nix: cur.ix, niy: cur.iy + 1, axis: 'v' },
            ];
            for( const m of moves ) {
                if( m.nix < 0 || m.nix >= xs.length || m.niy < 0 || m.niy >= ys.length ) continue;
                const nx = xs[ m.nix ], ny = ys[ m.niy ];
                if( blocked( cx, cy, nx, ny ) ) continue;
                let cost = cur.cost + Math.abs( nx - cx ) + Math.abs( ny - cy );
                if( cur.axis !== 's' && cur.axis !== m.axis ) cost += TURN_PENALTY;
                const state = `${ m.nix },${ m.niy },${ m.axis }`;
                if( cost < ( dist.get( state ) ?? Infinity ) ) {
                    dist.set( state, cost );
                    prev.set( state, cur.state );
                    heap.push( { ix: m.nix, iy: m.niy, axis: m.axis, cost, state } );
                }
            }
        }

        if( endState === null ) {
            return [ start, { x: end.x, y: start.y }, end ]; // fallback L-route
        }

        const points = [];
        let s = endState;
        while( s ) {
            const parts = s.split( ',' );
            points.push( { x: xs[ +parts[ 0 ] ], y: ys[ +parts[ 1 ] ] } );
            s = prev.get( s );
        }
        points.reverse();
        return mergeCollinearPoints( points );
    }

    function mergeCollinearPoints( points ) {
        if( points.length <= 2 ) return points.slice();
        const out = [ points[ 0 ] ];
        for( let i = 1; i < points.length - 1; i++ ) {
            const a = out[ out.length - 1 ], b = points[ i ], c = points[ i + 1 ];
            const collinear = ( a.x === b.x && b.x === c.x ) || ( a.y === b.y && b.y === c.y );
            if( ! collinear ) out.push( b );
        }
        out.push( points[ points.length - 1 ] );
        return out;
    }

    // point at the halfway distance along a polyline (for label placement)
    function pathMidpoint( points ) {
        if( ! points || points.length === 0 ) return { x: 0, y: 0 };
        if( points.length === 1 ) return points[ 0 ];
        let total = 0;
        for( let i = 1; i < points.length; i++ ) {
            total += Math.abs( points[ i ].x - points[ i - 1 ].x ) + Math.abs( points[ i ].y - points[ i - 1 ].y );
        }
        const half = total / 2;
        let acc = 0;
        for( let i = 1; i < points.length; i++ ) {
            const seg = Math.abs( points[ i ].x - points[ i - 1 ].x ) + Math.abs( points[ i ].y - points[ i - 1 ].y );
            if( acc + seg >= half ) {
                const t = seg === 0 ? 0 : ( half - acc ) / seg;
                return {
                    x: points[ i - 1 ].x + ( points[ i ].x - points[ i - 1 ].x ) * t,
                    y: points[ i - 1 ].y + ( points[ i ].y - points[ i - 1 ].y ) * t,
                };
            }
            acc += seg;
        }
        return points[ points.length - 1 ];
    }

    // counts how many connectors point at each action (for dynamic sizing)
    function countIncomingConnectors( actions ) {
        const counts = new Map();
        for( const action of actions || [] ) {
            const transitions = action.Transitions || {};
            const targets = [];
            if( transitions.NextAction ) targets.push( transitions.NextAction );
            for( const c of transitions.Conditions || [] ) if( c.NextAction ) targets.push( c.NextAction );
            for( const e of transitions.Errors || [] ) if( e.NextAction ) targets.push( e.NextAction );
            for( const t of targets ) counts.set( t, ( counts.get( t ) || 0 ) + 1 );
        }
        return counts;
    }

    // counts connectors leaving each element (keyed by the source Identifier), so a
    // node with many branches can grow tall enough to seat its outgoing lanes.
    function countOutgoingConnectors( actions ) {
        const counts = new Map();
        for( const action of actions || [] ) {
            const transitions = action.Transitions || {};
            let out = 0;
            if( transitions.NextAction ) out += 1;
            for( const c of transitions.Conditions || [] ) if( c.NextAction ) out += 1;
            for( const e of transitions.Errors || [] ) if( e.NextAction ) out += 1;
            if( out ) counts.set( action.Identifier, out );
        }
        return counts;
    }

    // order in which to fill `n` evenly-spaced lanes: the middle lane first, then
    // the far edges, then working inward, alternating right/left. order[k] is the
    // lane index (0..n-1, left→right) for the k-th connector, so the first/primary
    // connector takes the centre lane. e.g. n=5 → [2,4,0,3,1].
    function laneAssignmentOrder( n ) {
        if( n <= 0 ) return [];
        const mid = Math.floor( ( n - 1 ) / 2 );
        const order = [ mid ];
        const maxDist = Math.max( mid, n - 1 - mid );
        for( let d = maxDist; d >= 1; d-- ) {
            if( mid + d <= n - 1 ) order.push( mid + d );
            if( mid - d >= 0 ) order.push( mid - d );
        }
        return order;
    }

    // distance from a point to the nearest obstacle rectangle (0 if inside one)
    function rectClearanceAt( x, y, obstacles ) {
        let min = Infinity;
        for( const r of obstacles || [] ) {
            const dx = Math.max( r.x - x, 0, x - r.x2 );
            const dy = Math.max( r.y - y, 0, y - r.y2 );
            min = Math.min( min, Math.hypot( dx, dy ) );
        }
        return min;
    }

    // picks where to put a connector's label: the midpoint of the path segment
    // with the most clearance from elements (so the label sits in open space and
    // doesn't overwrite another element), breaking ties by segment length
    function pickLabelPoint( points, obstacles ) {
        if( ! points || points.length === 0 ) return { x: 0, y: 0 };
        if( points.length === 1 ) return points[ 0 ];
        let best = null, bestScore = -Infinity;
        for( let i = 1; i < points.length; i++ ) {
            const a = points[ i - 1 ], b = points[ i ];
            const mid = { x: ( a.x + b.x ) / 2, y: ( a.y + b.y ) / 2 };
            const len = Math.abs( b.x - a.x ) + Math.abs( b.y - a.y );
            const clear = rectClearanceAt( mid.x, mid.y, obstacles );
            const score = clear * 1000 + len; // clearance dominates, length breaks ties
            if( score > bestScore ) { bestScore = score; best = mid; }
        }
        return best;
    }

    // ---- Geometry helpers (also used by the renderer) -----------------------

    // clamps a value to [lo, hi]; returns lo when hi < lo (inverted range)
    function clampToEdge( value, lo, hi ) {
        if( hi < lo ) {
            return lo;
        }
        return Math.max( lo, Math.min( hi, value ) );
    }

    // removes consecutive duplicate points from a polyline
    function dedupePoints( points ) {
        const out = [];
        for( const p of points ) {
            const last = out[ out.length - 1 ];
            if( ! last || last.x !== p.x || last.y !== p.y ) {
                out.push( p );
            }
        }
        return out;
    }

    // builds an SVG path `d` string for a rect whose corners can be independently
    // rounded (0 = square corner). Lets the header round only its top corners and
    // the body its bottom corners so the two rects meet on a clean straight seam.
    function getRoundedRectPath( x, y, width, height, corners ) {
        const tl = corners.tl || 0, tr = corners.tr || 0, br = corners.br || 0, bl = corners.bl || 0;
        const x2 = x + width, y2 = y + height;
        let d = `M ${ x + tl } ${ y }`;
        d += ` L ${ x2 - tr } ${ y }`;
        if( tr ) { d += ` A ${ tr } ${ tr } 0 0 1 ${ x2 } ${ y + tr }`; }
        d += ` L ${ x2 } ${ y2 - br }`;
        if( br ) { d += ` A ${ br } ${ br } 0 0 1 ${ x2 - br } ${ y2 }`; }
        d += ` L ${ x + bl } ${ y2 }`;
        if( bl ) { d += ` A ${ bl } ${ bl } 0 0 1 ${ x } ${ y2 - bl }`; }
        d += ` L ${ x } ${ y + tl }`;
        if( tl ) { d += ` A ${ tl } ${ tl } 0 0 1 ${ x + tl } ${ y }`; }
        d += ` Z`;
        return d;
    }

    // returns true if the segment a→b is blocked by any obstacle rectangle
    function segmentBlocked( a, b, obstacles ) {
        for( const r of obstacles ) {
            if( segmentCrossesRect( a.x, a.y, b.x, b.y, r ) ) {
                return true;
            }
        }
        return false;
    }

    // returns the de-duplicated list of outgoing transitions for one action,
    // matching the draw step's nextIdDrawn logic: the success edge is added only
    // once, as the last item (isSuccess=true, type=null), when no condition/error
    // already targets it. Each entry: { nextAction, text, isSuccess, type }.
    function buildConnectorList( action ) {
        const t = action.Transitions;
        if( ! t ) {
            return [];
        }
        const list = [];
        let nextDrawn = false;
        for( const c of t.Conditions || [] ) {
            if( ! c.NextAction ) {
                continue;
            }
            const text = `${ c.Condition?.Operator } ${ c.Condition?.Operands }`;
            const isSuccess = c.NextAction === t.NextAction;
            list.push( { nextAction: c.NextAction, text, isSuccess, type: "Condition" } );
            if( isSuccess ) {
                nextDrawn = true;
            }
        }
        for( const e of t.Errors || [] ) {
            if( ! e.NextAction ) {
                continue;
            }
            const isSuccess = e.NextAction === t.NextAction;
            list.push( { nextAction: e.NextAction, text: e.ErrorType ?? '', isSuccess, type: "Error" } );
            if( isSuccess ) {
                nextDrawn = true;
            }
        }
        if( t.NextAction && ! nextDrawn ) {
            list.push( { nextAction: t.NextAction, text: '', isSuccess: true, type: null } );
        }
        return list;
    }

    // ---- Column reflow (widen inter-column gaps to fit connector lanes) ------

    // groups elements into columns by x: elements within `tolerance` of a
    // column's left edge join it. Returns columns left→right, each with
    // { left, right, ids } where left/right span the column's member rectangles.
    function clusterColumns( elements, tolerance ) {
        const sorted = [ ...elements ].sort( ( a, b ) => a.x - b.x );
        const columns = [];
        for( const el of sorted ) {
            const last = columns[ columns.length - 1 ];
            if( last && el.x - last.left <= tolerance ) {
                last.ids.push( el.id );
                last.right = Math.max( last.right, el.x + el.width );
            } else {
                columns.push( { left: el.x, right: el.x + el.width, ids: [ el.id ] } );
            }
        }
        return columns;
    }

    // computes a new left-x for each column so every inter-column gap is wide
    // enough for the vertical connector lanes that cross it. Gaps only grow
    // (never shrink below the original spacing). Returns an array of new left-x.
    function computeColumnReflow( columns, connectors, minLaneWidth, edgeMargin ) {
        const colOf = new Map();
        columns.forEach( ( c, i ) => c.ids.forEach( id => colOf.set( id, i ) ) );

        // demand[k] = cross-column connectors whose vertical run sits in gap k
        const demand = new Array( Math.max( 0, columns.length - 1 ) ).fill( 0 );
        for( const conn of connectors || [] ) {
            const s = colOf.get( conn.src ), t = colOf.get( conn.tgt );
            if( s == null || t == null || s === t ) continue;
            const gap = t > s ? t - 1 : t; // gap on the source side of the target
            if( gap >= 0 && gap < demand.length ) demand[ gap ] += 1;
        }

        const newLeft = new Array( columns.length );
        if( columns.length ) newLeft[ 0 ] = columns[ 0 ].left;
        for( let i = 1; i < columns.length; i++ ) {
            const prevWidth = columns[ i - 1 ].right - columns[ i - 1 ].left;
            const prevRight = newLeft[ i - 1 ] + prevWidth;
            const currentGap = columns[ i ].left - columns[ i - 1 ].right;
            const neededGap = demand[ i - 1 ] * minLaneWidth + 2 * edgeMargin;
            newLeft[ i ] = prevRight + Math.max( currentGap, neededGap );
        }
        return newLeft;
    }

    return {
        ACTION_TYPE_MAP,
        GPT_SYSTEM_PROMPT,
        MAX_DATA_CHARS,
        GPT_DEFAULTS,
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
    };
} ) );
