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

let sessionId;             // host session cookies; reused across flows on the host
let pendingFlowData;       // { flow, displayType } queued to send to the popup iframe
let injectedFlowId;        // the ?id= the visible button bar belongs to
let currentFlowDefinition; // parsed definition for the flow currently handled
let currentFlowId;         // the ?id= currentFlowDefinition belongs to
let fetchInFlightId;       // the ?id= a flow-definition fetch is running for
let outsideClickHandler;   // document-level listener that closes the iframe on outside click

function currentUrlFlowId() {
    return new URLSearchParams( location.search ).get( "id" );
}

// hides the iframe and resets both button labels to their "View" state
function closeIframe() {
    const iframe = document.getElementById( "flowIframe" );
    const toggleFlowButton = document.getElementById( "toggleFlowButton" );
    const toggleDefinitionButton = document.getElementById( "toggleDefinitionButton" );
    if( iframe ) {
        iframe.style.display = "none";
    }
    if( toggleFlowButton ) {
        toggleFlowButton.innerText = "View Flow";
    }
    if( toggleDefinitionButton ) {
        toggleDefinitionButton.innerText = "View Flow Definition";
    }
    if( outsideClickHandler ) {
        document.removeEventListener( "click", outsideClickHandler, true );
        outsideClickHandler = undefined;
    }
}

// sends pendingFlowData to the popup iframe via postMessage
function deliverFlowToIframe() {
    const iframe = document.getElementById( "flowIframe" );
    if( iframe && pendingFlowData ) {
        iframe.contentWindow.postMessage(
            { type: "flowExtData", ...pendingFlowData },
            new URL( chrome.runtime.getURL( "" ) ).origin
        );
    }
}

// popup.js fires "flowExtReady" once all its scripts have loaded
window.addEventListener( "message", function( event ) {
    const iframe = document.getElementById( "flowIframe" );
    if( event.source === iframe?.contentWindow && event.data?.type === "flowExtReady" ) {
        deliverFlowToIframe();
    }
} );

// remove the injected bar/iframe and clear flow-specific state, so leaving the
// designer or switching flows starts clean instead of leaving stale UI behind
function teardownInjection() {
    if( outsideClickHandler ) {
        document.removeEventListener( "click", outsideClickHandler, true );
        outsideClickHandler = undefined;
    }
    document.getElementById( "flowExtButtonBar" )?.remove();
    document.getElementById( "flowExtErrorBanner" )?.remove();
    document.getElementById( "flowIframe" )?.remove();
    pendingFlowData = undefined;
    injectedFlowId = undefined;
    currentFlowDefinition = undefined;
    currentFlowId = undefined;
    fetchInFlightId = undefined;
}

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

// single entry point, driven by the MutationObserver: keeps the extension UI in
// sync with whatever flow is open, across SPA navigation (no full page reload)
let handleChanges = function() {
    const designerPresent = !! document.querySelector( SELECTORS.graphContainer );
    const currentId = currentUrlFlowId();

    // tear down stale UI when we leave the designer or move to a different flow
    const hasInjection = !! ( document.getElementById( "flowExtButtonBar" )
        || document.getElementById( "flowExtErrorBanner" ) );
    if( hasInjection && ( ! designerPresent || currentId !== injectedFlowId ) ) {
        teardownInjection();
    }

    if( ! designerPresent || ! currentId ) {
        return;
    }
    // button bar or error banner already shown for this flow — stop here; the
    // error banner includes a Retry button for manual re-fetch
    if( document.getElementById( "flowExtButtonBar" )
            || document.getElementById( "flowExtErrorBanner" ) ) {
        return;
    }
    // definition already fetched for this flow: (re)attempt injection now — the
    // observer just fired, so a header/toolbar anchor that was missing earlier
    // (slow load / large flow) may finally be present
    if( currentFlowDefinition && currentFlowId === currentId ) {
        prepareForDiagram( currentFlowDefinition );
        return;
    }
    // otherwise fetch this flow's definition once
    if( fetchInFlightId === currentId ) {
        return;
    }
    getSessionId( currentId );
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

// back/forward navigation may not mutate the DOM immediately
window.addEventListener( "popstate", () => setTimeout( handleChanges, 200 ) );

// run once in case the designer is already mounted at injection time
handleChanges();

function getSessionId( flowId ) {
    fetchInFlightId = flowId;
    // get session from background script
    let getHostMessage = { message: GETSESSION
        , url: location.protocol + '//' + location.host
    };
    try {
        chrome.runtime.sendMessage( getHostMessage, resultData => {
            sessionId = resultData;

            // now that session is available, get flow definition
            getFlowDefinition( sessionId, flowId );
        } );
    } catch( e ) {
        fetchInFlightId = undefined;
        console.error( e.message );
    }
}

function getFlowDefinition( sessionId, flowId ) {
    // get flow definition
    let id = flowId ?? currentUrlFlowId();
    if( ! id ) {
        fetchInFlightId = undefined;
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
            fetchInFlightId = undefined;

            // the user may have navigated to a different flow while we fetched;
            // discard this result so we don't show stale data
            if( id !== currentUrlFlowId() ) {
                return;
            }

            let flowDefinition = data;

            if( flowDefinition.contactFlowContent ) {
                flowDefinition.contactFlowContent = JSON.parse( flowDefinition.contactFlowContent );
            } else {
                flowDefinition.contactFlowContent = JSON.parse( flowDefinition.ContactFlowModuleContent );
            }

            // cache the definition for this flow; the observer will (re)attempt
            // injection until the header/toolbar anchor is available
            currentFlowDefinition = flowDefinition;
            currentFlowId = id;
            prepareForDiagram( flowDefinition );
        } )
        .catch( ( error ) => {
            fetchInFlightId = undefined;
            console.error( "Amazon Connect Flow Extension: could not load the flow definition.", error );
            showFetchError( error.message || String( error ) );
        } );
}

// injects a visible error notice with a Retry button. Uses a distinct id from the
// success button bar so handleChanges() can distinguish the two states and so a
// Retry click removes only the error element before re-fetching.
function showFetchError( errorMessage ) {
    if( document.getElementById( "flowExtButtonBar" )
            || document.getElementById( "flowExtErrorBanner" ) ) {
        return;
    }
    const container = document.querySelector( SELECTORS.flowActionButtons )
        ?? document.querySelector( SELECTORS.designerContainer );
    if( ! container ) {
        return;
    }
    const errEl = document.createElement( "div" );
    errEl.setAttribute( "id", "flowExtErrorBanner" );
    errEl.style.cssText = "color: #c62828; font-size: 12px; padding: 4px 8px; "
        + "display: flex; align-items: center; gap: 6px;";
    errEl.title = errorMessage;

    const label = document.createElement( "span" );
    label.textContent = "⚠ Flow Extension: could not load flow definition";
    errEl.appendChild( label );

    const retryButton = document.createElement( "button" );
    retryButton.setAttribute( "type", "button" );
    retryButton.setAttribute( "style", BUTTON_STYLE );
    retryButton.textContent = "Retry";
    retryButton.addEventListener( "click", function() {
        errEl.remove();
        getSessionId( currentUrlFlowId() );
    } );
    errEl.appendChild( retryButton );

    container.insertBefore( errEl, container.firstChild );
    injectedFlowId = currentUrlFlowId();
}

function prepareForDiagram( flowDefinitionParam ) {
    // prefer anchoring the buttons to the flow title (top of the page); fall back
    // to the toolbar / designer container if the title is not present
    let flowTitle = document.querySelector( SELECTORS.flowTitle );
    let fallbackContainer = document.querySelector( SELECTORS.flowActionButtons )
                            ?? document.querySelector( SELECTORS.designerContainer );
    if( ! flowTitle && ! fallbackContainer ) {
        // anchors not rendered yet (slow load / large flow). Don't retry on a
        // timer that can give up forever — the MutationObserver calls us again
        // when the header/toolbar finally appears.
        return;
    }

    let buttonContainer = document.createElement( "div" );
    buttonContainer.setAttribute( "id", "flowExtButtonBar" );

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
        // above the iframe so it stays visible while the diagram is open. Use the
        // title's full text extent (scrollWidth) rather than its box edge, so a
        // long name that overflows its box isn't covered by the bar.
        let rect = flowTitle.getBoundingClientRect();
        let top = Math.round( rect.top );
        let titleRight = Math.max( rect.right, rect.left + flowTitle.scrollWidth );

        // append hidden first so we can measure the bar's own width, then clamp
        // the left so a very long title / narrow window can't push it off-screen
        buttonContainer.setAttribute( "style", BUTTON_BAR_FIXED_STYLE
            + `top: ${ top }px; left: 0px; visibility: hidden;` );
        document.body.appendChild( buttonContainer );

        const margin = 8;
        const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
        const maxLeft = Math.max( margin, viewportWidth - buttonContainer.offsetWidth - margin );
        const left = Math.min( Math.round( titleRight + BUTTON_BAR_TITLE_GAP ), maxLeft );
        buttonContainer.setAttribute( "style", BUTTON_BAR_FIXED_STYLE
            + `top: ${ top }px; left: ${ left }px;` );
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

    // remember which flow this bar belongs to so navigation can tear it down
    injectedFlowId = currentFlowId ?? currentUrlFlowId();
}

function showDiagram( flowDefinitionParam, sourceButton ) {
    let toggleFlowButton = document.getElementById( "toggleFlowButton" );
    let toggleDefinitionButton = document.getElementById( "toggleDefinitionButton" );
    let flowIframe = document.getElementById( "flowIframe" );
    let buttonIsDefinitionButton = ( sourceButton.innerText.includes( "Definition" ) );
    const type = ( buttonIsDefinitionButton ? "Flow Definition" : "Flow" );

    if( sourceButton.innerText !== "View Flow" && sourceButton.innerText !== "View Flow Definition" ) {
        // button is already in "Hide" state — close the iframe
        closeIframe();
        return;
    }

    // reset both, then mark only the clicked button as active
    toggleFlowButton.innerText = "View Flow";
    toggleDefinitionButton.innerText = "View Flow Definition";
    sourceButton.innerText = "Hide " + type;

    // store flow data; deliverFlowToIframe() sends it when the popup is ready
    pendingFlowData = { flow: flowDefinitionParam, displayType: type };

    if( ! flowIframe ) {
        let designerContainer = document.querySelector( SELECTORS.designerContainer )
                            ?? document.querySelector( SELECTORS.graphContainer );
        let popupSrc = chrome.runtime.getURL( "popup.html" );
        flowIframe = document.createElement( "iframe" );
        flowIframe.setAttribute( "id", "flowIframe" );
        flowIframe.style.position = "absolute";
        flowIframe.style.top = "130px";
        flowIframe.style.left = "60px";
        flowIframe.style.zIndex = "999";
        flowIframe.setAttribute( "width", designerContainer.offsetWidth + 60 );
        flowIframe.setAttribute( "height", designerContainer.offsetHeight + 60 );
        flowIframe.src = popupSrc;
        designerContainer.appendChild( flowIframe );
        // popup.js fires "flowExtReady" when loaded; the window.addEventListener
        // above will call deliverFlowToIframe() at that point
    } else {
        flowIframe.style.display = "block";
        // popup is already running — deliver immediately without waiting for ready
        deliverFlowToIframe();
    }

    // close the iframe when the user clicks anywhere outside it or the button bar
    if( outsideClickHandler ) {
        document.removeEventListener( "click", outsideClickHandler, true );
    }
    outsideClickHandler = function( event ) {
        const bar = document.getElementById( "flowExtButtonBar" );
        const iframe = document.getElementById( "flowIframe" );
        if( ! iframe || iframe.style.display === "none" ) {
            return;
        }
        if( ( bar && bar.contains( event.target ) ) || event.target === iframe ) {
            return;
        }
        closeIframe();
    };
    document.addEventListener( "click", outsideClickHandler, true );
}