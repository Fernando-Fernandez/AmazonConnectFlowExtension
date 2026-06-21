// AI provider panel: the setup dialog, provider/model selection, quick prompts,
// and dispatch to the chosen model. Relies on constants/state from
// diagramConfig.js and the request/response helpers (PROVIDERS, QUICK_PROMPTS,
// buildProviderRequest, parseProviderResponse) from flowUtils.js — both loaded
// before this script in popup.html.

// resolves a provider's stored API key. For openai, falls back to the legacy
// 'openAIKey' entry saved by older versions and migrates it forward so later
// lookups use the per-provider key.
function getProviderKey( providerId ) {
    const name = providerKeyName( providerId );
    return chrome.storage.local.get( [ name, LEGACY_OPENAI_KEY ] ).then( stored => {
        let key = stored?.[ name ];
        if( ! key && providerId === "openai" && stored?.[ LEGACY_OPENAI_KEY ] ) {
            key = stored[ LEGACY_OPENAI_KEY ];
            chrome.storage.local.set( { [ name ]: key } );
            chrome.storage.local.remove( LEGACY_OPENAI_KEY );
        }
        return key;
    } );
}

// populates the provider dropdown and restores the last selection
function initProviderUI() {
    const providerSelect = document.getElementById( "providerSelect" );
    for( const [ id, cfg ] of Object.entries( PROVIDERS ) ) {
        const option = document.createElement( "option" );
        option.value = id;
        option.textContent = cfg.label;
        providerSelect.appendChild( option );
    }

    chrome.storage.local.get( PROVIDER_PREF_KEY ).then( stored => {
        const saved = stored?.[ PROVIDER_PREF_KEY ];
        if( saved && PROVIDERS[ saved ] ) {
            providerSelect.value = saved;
        }
        onProviderChange();
    } );
}

// called when the provider changes: refresh the model list, key field, and
// persist the selection. For Ollama, fetches available models from the local API.
function onProviderChange() {
    const providerId = document.getElementById( "providerSelect" ).value;
    const cfg = PROVIDERS[ providerId ];
    const modelSelect = document.getElementById( "modelSelect" );
    const keyRow = document.getElementById( "keyRow" );
    const keyLabel = document.getElementById( "keyLabel" );
    const apiKeyInput = document.getElementById( "apiKeyInput" );

    chrome.storage.local.set( { [ PROVIDER_PREF_KEY ]: providerId } );

    // local providers (Ollama) need no key
    keyRow.style.display = cfg.needsKey ? "block" : "none";
    keyLabel.textContent = cfg.keyLabel;
    apiKeyInput.value = "";

    if( providerId === "ollama" ) {
        populateOllamaModels( modelSelect, cfg );
    } else {
        populateStaticModels( modelSelect, cfg );
    }

    // surface the stored key (migrating the legacy openAIKey for openai)
    if( cfg.needsKey ) {
        getProviderKey( providerId ).then( key => {
            if( key ) {
                apiKeyInput.value = key;
            }
        } );
    }
}

// populates modelSelect from the hardcoded list and restores the stored choice
function populateStaticModels( modelSelect, cfg ) {
    const providerId = document.getElementById( "providerSelect" ).value;
    modelSelect.innerHTML = "";
    cfg.models.forEach( model => {
        const option = document.createElement( "option" );
        option.value = model;
        option.textContent = model;
        modelSelect.appendChild( option );
    } );
    chrome.storage.local.get( providerModelName( providerId ) ).then( stored => {
        const savedModel = stored?.[ providerModelName( providerId ) ];
        modelSelect.value = ( savedModel && cfg.models.includes( savedModel ) )
            ? savedModel : cfg.defaultModel;
        updateActiveConfig();
    } );
}

// fetches available Ollama models from the local API; falls back to the hardcoded
// list when the API is unreachable (Ollama not running / origins not configured)
async function populateOllamaModels( modelSelect, cfg ) {
    const providerId = "ollama";
    let names = cfg.models; // default fallback

    try {
        const res = await fetch( "http://127.0.0.1:11434/api/tags" );
        if( res.ok ) {
            const data = await res.json();
            if( Array.isArray( data?.models ) && data.models.length ) {
                names = data.models.map( m => m.name );
            }
        }
    } catch( _ ) {
        // Ollama unreachable — fall through to the hardcoded list
    }

    // the user may have switched to a different provider while the fetch was in flight
    if( document.getElementById( "providerSelect" ).value !== "ollama" ) {
        return;
    }

    modelSelect.innerHTML = "";
    names.forEach( name => {
        const option = document.createElement( "option" );
        option.value = name;
        option.textContent = name;
        modelSelect.appendChild( option );
    } );

    chrome.storage.local.get( providerModelName( providerId ) ).then( stored => {
        if( document.getElementById( "providerSelect" ).value !== "ollama" ) {
            return;
        }
        const savedModel = stored?.[ providerModelName( providerId ) ];
        modelSelect.value = ( savedModel && names.includes( savedModel ) )
            ? savedModel : ( names[ 0 ] ?? cfg.defaultModel );
        updateActiveConfig();
    } );
}

// warms an Ollama model so the first query responds quickly (fire-and-forget)
async function preloadOllamaModel( model ) {
    try {
        await fetch( "http://localhost:11434/api/generate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify( { model, keep_alive: "30m" } ),
        } );
    } catch( _ ) {
        // best-effort: ignore errors (Ollama may not be running)
    }
}

// saves the API key for the currently selected provider
function setKey() {
    const statusEl = document.getElementById( "setupStatus" );
    const providerId = document.getElementById( "providerSelect" ).value;
    const apiKeyInput = document.getElementById( "apiKeyInput" );

    chrome.storage.local.set( { [ providerKeyName( providerId ) ]: apiKeyInput.value } ).then( () => {
        statusEl.innerText = `${ PROVIDERS[ providerId ].label } key saved.`;
    } );
}

// builds the row of one-click prompt buttons; clicking one selects it as the
// active prompt (the "Ask AI" button then sends it)
function initQuickPrompts() {
    const container = document.getElementById( "quickPrompts" );
    const promptInput = document.getElementById( "promptInput" );
    if( ! container ) {
        return;
    }
    // seed the editable input with the first prompt so "Ask AI" works as-is
    if( promptInput ) {
        promptInput.value = QUICK_PROMPTS[ 0 ].prompt;
    }
    QUICK_PROMPTS.forEach( ( quickPrompt ) => {
        const button = document.createElement( "button" );
        button.type = "button";
        button.textContent = quickPrompt.label;
        button.title = quickPrompt.prompt;
        // copy the preset into the editable input, then submit it immediately
        button.addEventListener( "click", function() {
            if( promptInput ) {
                promptInput.value = quickPrompt.prompt;
            }
            askAI( quickPrompt.prompt );
        } );
        container.appendChild( button );
    } );
}

// shows the current provider/model under the "Ask AI" heading
function updateActiveConfig() {
    const el = document.getElementById( "activeConfig" );
    if( ! el ) {
        return;
    }
    const providerId = document.getElementById( "providerSelect" ).value;
    const model = document.getElementById( "modelSelect" ).value;
    el.textContent = ( providerId && PROVIDERS[ providerId ] )
        ? `${ PROVIDERS[ providerId ].label } - ${ model }` : "";
}

// asks the model a prompt: the given one (from a quick-prompt button) or, when
// called from the "Ask AI" button, whatever is in the editable prompt input
function askAI( prompt ) {
    const errorSpan = document.getElementById( "error" );
    errorSpan.style.color = "#c62828";
    errorSpan.innerText = "";

    if( ! lastFlowTable ) {
        errorSpan.innerText = "Open a flow definition first.";
        return;
    }

    const promptInput = document.getElementById( "promptInput" );
    const finalPrompt = ( prompt ?? promptInput?.value ?? "" ).trim();
    if( ! finalPrompt ) {
        errorSpan.innerText = "Enter a prompt, or pick one above.";
        return;
    }

    const providerId = document.getElementById( "providerSelect" ).value;
    const model = document.getElementById( "modelSelect" ).value;
    const cfg = PROVIDERS[ providerId ];

    getProviderKey( providerId ).then( apiKey => {
        if( cfg.needsKey && ! apiKey ) {
            errorSpan.innerText = `No ${ cfg.label } key set — open AI Setup.`;
            return;
        }

        sendToProvider( {
            provider: providerId,
            model,
            apiKey,
            resultData: lastFlowTable,
            prompt: finalPrompt,
        } );
    } );
}

async function sendToProvider( { provider, model, apiKey, resultData, prompt } ) {
    const spinner = document.getElementById( "spinner" );
    const responseSpan = document.getElementById( "response" );
    const errorSpan = document.getElementById( "error" );
    const label = PROVIDERS[ provider ].label;

    // reuse a recent answer (5 min) for the same provider/model/flow
    const cacheKey = JSON.stringify( { provider, model, resultData, prompt } );
    const cached = sessionStorage.getItem( cacheKey );
    if( cached ) {
        const parsed = JSON.parse( cached );
        if( Math.abs( Date.now() - parsed.cachedDate ) < 300000 ) {
            responseSpan.innerText = `${ label } (cached): ${ parsed.text }`;
            lastAiResponse = parsed.text;
            return;
        }
    }

    let request;
    try {
        request = buildProviderRequest( { provider, model, apiKey, resultData, prompt } );
    } catch( e ) {
        errorSpan.innerText = e.message;
        return;
    }

    spinner.style.display = "inline-block";
    responseSpan.innerText = `Waiting for ${ label }...`;

    try {
        const t0 = Date.now();
        const httpResponse = await fetch( request.url, {
            method: "POST",
            headers: request.headers,
            body: request.body,
        } );
        const json = await httpResponse.json();
        const elapsedSec = ( ( Date.now() - t0 ) / 1000 ).toFixed( 1 );
        const { text, error } = parseProviderResponse( provider, json );

        if( error ) {
            errorSpan.innerText = `${ label }: ${ error }`;
            responseSpan.innerText = "";
        } else if( ! text ) {
            errorSpan.innerText = `${ label } returned no content.`;
            responseSpan.innerText = "";
        } else {
            responseSpan.innerText = `${ label } (${ elapsedSec }s): ${ text }`;
            lastAiResponse = text;
            sessionStorage.setItem( cacheKey, JSON.stringify( { cachedDate: Date.now(), text } ) );
        }
    } catch( e ) {
        // Ollama is the usual culprit here (not running, or origin not allowed)
        errorSpan.innerText = provider === "ollama"
            ? `Could not reach Ollama at localhost:11434. Is it running, and is the extension allowed via OLLAMA_ORIGINS?`
            : `Request to ${ label } failed: ${ e.message }`;
        responseSpan.innerText = "";
    } finally {
        spinner.style.display = "none";
    }
}
