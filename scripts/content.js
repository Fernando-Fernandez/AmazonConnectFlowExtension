// checks whether the right page is open
// then fetches session id from cookie
// then calls tooling API to get flow definition
// then creates mouse over event handlers on each of the flow Divents
// the handlers will display a tooltip with information from the Divent found in the flow definition

const GETSESSION = "getSession";
const BUTTON_SECTION_STYLE = "display: flex; flex-direction: row; flex-wrap: nowrap; gap: 10px; align-items: center; margin: 8px 0; ";
// when anchored to the flow title, the bar is fixed to the right of the title and
// floats above the diagram iframe (which uses z-index 999) so it is never covered
const BUTTON_BAR_FIXED_STYLE = "display: flex; flex-direction: row; flex-wrap: nowrap; gap: 10px; align-items: center; position: fixed; z-index: 1000; ";
// horizontal gap between the title (and its edit icon) and the button bar
const BUTTON_BAR_TITLE_GAP = 60;
const BUTTON_STYLE = "background-color: blueviolet!important; color: white!important; "
    + "border: none!important; border-radius: 8px!important; padding: 6px 12px!important; cursor: pointer!important; ";

let sessionId;

// Selectors for the Amazon Connect flow designer. Connect is a single-page app
// whose internal markup changes between releases, so every DOM hook lives here
// in one place. These target data-testid attributes (which AWS ships for test
// automation) instead of positional/nth-child chains, which broke when the
// designer was rebuilt from picasa-* elements onto lily-* + data-testid markup.
const SELECTORS = {
    // the flow designer canvas container; present once the designer has rendered
    graphContainer: '[data-testid="graph-container"]',
    // overall designer area, used as the diagram iframe parent and for sizing
    designerContainer: '[data-testid="designer-page-container"]',
    // toolbar row holding Save/Publish/export; fallback button injection point
    flowActionButtons: '[data-testid="flow-action-buttons"]',
    // the flow title (h1) near the top of the page; preferred button injection
    // point because it sits above the diagram iframe overlay
    flowTitle: '[data-testid="headline-text"]',
};

let handleChanges = function() {
    // wait until the flow designer canvas has rendered
    if( ! document.querySelector( SELECTORS.graphContainer ) ) {
        return;
    }

    // skip if our button is already present, or the session was already fetched
    if( document.getElementById( "toggleFlowButton" ) || sessionId ) {
        return;
    }

    getSessionId();
};

// debounce the observer so a burst of SPA mutations triggers a single check
let observerDebounceTimer;
const observer = new MutationObserver( () => {
    clearTimeout( observerDebounceTimer );
    observerDebounceTimer = setTimeout( handleChanges, 200 );
} );
const elementToTrack = document.body;
if( elementToTrack ) {
    observer.observe( elementToTrack, { childList: true, subtree: true } );
}

// only execute event setup if within the right page
let url = location.href;
if( url.includes( '/contact-flows/' ) ) {
    getSessionId();
}

function getSessionId() {
    // get session from background script
    let getHostMessage = { message: GETSESSION
        , url: location.protocol + '//' + location.host 
    };
    try {
        chrome.runtime.sendMessage( getHostMessage, resultData => {
            // console.log( resultData );
            sessionId = resultData;

            // now that session is available, get flow definition
            getFlowDefinition( sessionId );
        } );
    } catch( e ) {
        console.error( e.message );
    }
}

function getFlowDefinition( sessionId ) {
    // get flow definition
    let params = new URLSearchParams( location.search );
    let id = params.get( "id" );
    if( ! id ) {
        console.error( "Amazon Connect Flow Extension: no flow id found in the page URL." );
        return;
    }

    let endpoint = location.protocol + "//" + location.host
    if( id.includes( "flow-module" ) ) {
        endpoint += "/contact-flows/api/flows-module?version=V2&contactFlowModuleId=" + id;
    } else {
        endpoint += "/contact-flows/api/flows?version=V2&contactFlowArn=" + id;
    }
    let request = {
        method: "GET"
        , headers: {
          "Content-Type": "application/json"
          , "cookie": sessionId
        }
    };
    fetch( endpoint, request )
        .then( ( response ) => {
            if( ! response.ok ) {
                throw new Error( `flow definition request failed with status ${response.status} ${response.statusText}` );
            }
            return response.json();
        } )
        .then( ( data ) => {
            let flowDefinition = data;

            if( flowDefinition.contactFlowContent ) {
                flowDefinition.contactFlowContent = JSON.parse( flowDefinition.contactFlowContent );
            } else {
                flowDefinition.contactFlowContent = JSON.parse( flowDefinition.ContactFlowModuleContent );
            }

            prepareForDiagram( flowDefinition );
        } )
        .catch( ( error ) => {
            console.error( "Amazon Connect Flow Extension: could not load the flow definition.", error );
        } );
}

let instantiationTimer;
let prepareAttempts = 0;
const MAX_PREPARE_ATTEMPTS = 15;
function prepareForDiagram( flowDefinitionParam ) {
    // prefer anchoring the buttons to the flow title (top of the page); fall back
    // to the toolbar / designer container if the title is not present
    let flowTitle = document.querySelector( SELECTORS.flowTitle );
    let fallbackContainer = document.querySelector( SELECTORS.flowActionButtons )
                            ?? document.querySelector( SELECTORS.designerContainer );
    if( ! flowTitle && ! fallbackContainer ) {
        // anchor not rendered yet; retry a bounded number of times so a markup
        // change can't spin this timer forever
        if( prepareAttempts++ >= MAX_PREPARE_ATTEMPTS ) {
            console.error( "Amazon Connect Flow Extension: flow designer header not found; giving up." );
            return;
        }
        instantiationTimer = setTimeout( () => {
            prepareForDiagram( flowDefinitionParam );
        }, 2000 );
        return;
    }
    clearTimeout( instantiationTimer );
    prepareAttempts = 0;

    let buttonContainer = document.createElement( "div" );

    let viewFlowInnerButton = document.createElement( "button" );
    viewFlowInnerButton.setAttribute( "type", "button" );
    viewFlowInnerButton.setAttribute( "style", BUTTON_STYLE );
    viewFlowInnerButton.setAttribute( "id", "toggleFlowButton" );
    viewFlowInnerButton.innerText = "View Flow";

    let viewDefinitionInnerButton = document.createElement( "button" );
    viewDefinitionInnerButton.setAttribute( "type", "button" );
    viewDefinitionInnerButton.setAttribute( "style", BUTTON_STYLE );
    viewDefinitionInnerButton.setAttribute( "id", "toggleDefinitionButton" );
    viewDefinitionInnerButton.innerText = "View Flow Definition";

    buttonContainer.appendChild( viewFlowInnerButton );
    buttonContainer.appendChild( viewDefinitionInnerButton );
    if( flowTitle ) {
        // place the bar to the right of the title, aligned to its top, and fixed
        // above the iframe so it stays visible while the diagram is open
        let rect = flowTitle.getBoundingClientRect();
        buttonContainer.setAttribute( "style", BUTTON_BAR_FIXED_STYLE
            + `top: ${ Math.round( rect.top ) }px; left: ${ Math.round( rect.right + BUTTON_BAR_TITLE_GAP ) }px;` );
        document.body.appendChild( buttonContainer );
    } else {
        buttonContainer.setAttribute( "style", BUTTON_SECTION_STYLE );
        fallbackContainer.insertBefore( buttonContainer, fallbackContainer.firstChild );
    }

    viewFlowInnerButton.addEventListener( "click", function() { 
        showDiagram( flowDefinitionParam, viewFlowInnerButton ); 
    } );
    viewDefinitionInnerButton.addEventListener( "click", function() { 
        showDiagram( flowDefinitionParam, viewDefinitionInnerButton ); 
    } );
}

function showDiagram( flowDefinitionParam, sourceButton ) {
    // toggle either button or both depending on state
    let toggleFlowButton = document.getElementById( "toggleFlowButton" );
    let toggleDefinitionButton = document.getElementById( "toggleDefinitionButton" );
    let flowIframe = document.getElementById( "flowIframe" );
    let buttonIsDefinitionButton = ( sourceButton.innerText.includes( "Definition" ) );
    const type = ( buttonIsDefinitionButton ? "Flow Definition" : "Flow" );
    if( sourceButton.innerText !== "View Flow" && sourceButton.innerText !== "View Flow Definition" ) {
        // toggle both buttons off
        toggleFlowButton.innerText = "View Flow";
        toggleDefinitionButton.innerText = "View Flow Definition";
        if( flowIframe ) {
            flowIframe.style.display = "none";
        }
        return;
    } else {
        // toggle on the button that was clicked
        toggleFlowButton.innerText = "View Flow";
        toggleDefinitionButton.innerText = "View Flow Definition";
        sourceButton.innerText = "Hide " + type;
    }

    if( ! flowIframe ) {
        let designerContainer = document.querySelector( SELECTORS.designerContainer )
                            ?? document.querySelector( SELECTORS.graphContainer );
        // append iframe
        let popupSrc = chrome.runtime.getURL( "popup.html" );
        flowIframe = document.createElement( "iframe" );
        flowIframe.setAttribute( "id", "flowIframe" );
        flowIframe.style.position = "absolute";
        flowIframe.style.top = "110px";
        flowIframe.style.left = "60px";
        flowIframe.style.zIndex = "999";
        flowIframe.setAttribute( "width", designerContainer.offsetWidth );
        flowIframe.setAttribute( "height", designerContainer.offsetHeight );
        flowIframe.src = popupSrc;
        designerContainer.appendChild( flowIframe );
    } else {
        flowIframe.style.display = "block";
    }

    instantiationTimer = setTimeout( () => {
        clearTimeout( instantiationTimer );
        chrome.runtime.sendMessage( { flow: flowDefinitionParam, type: type } );
    }, 1000 );
    
}