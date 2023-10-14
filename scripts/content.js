// checks whether the right page is open
// then fetches session id from cookie
// then calls tooling API to get flow definition
// then creates mouse over event handlers on each of the flow Divents
// the handlers will display a tooltip with information from the Divent found in the flow definition

const GETSESSION = "getSession";

let sessionId, flowDefinition;

let handleChanges = function( mutationList, observer ) { 
    // look for flow designer with canvas
    let flowDesigner = document.querySelectorAll( "#graph-container DIV" );
    // look for the Publish button
    // let publishButton = document.querySelectorAll( "picasa-button[data-testid='publish-button']" );
    if( ! flowDesigner || flowDesigner.length == 0 ) {
        return;
    }
    // if( flowDesigner.length <= 1 || ! flowDesigner[ 1 ] || flowDesigner[ 1 ].childNodes.length < 1 
    //         || flowDesigner[ 1 ].childNodes[ 0 ].tagName !== "CANVAS" ) {
    //     return;
    // }
    
    let terminateOption = document.querySelector( "#flow-designer-layout > div > div > div > div"
                                        + " > div:nth-child(7) > div > picasa-text[type='body2']" );
    if( ! terminateOption ) {
        return;
    }
    
    // skip if extension button is present
    let toggleFlowButton = document.getElementById( "toggleFlowButton" );
    if( toggleFlowButton || sessionId ) {
        return;
    }

    // console.log( mutationList );
    getSessionId();
};

const observer = new MutationObserver( handleChanges );
const elementToTrack = document.body; //document.querySelector( '.connect-layout-container' );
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
    let flowDefinition = fetch( endpoint, request )
                    .then( ( response ) => response.json() )
                    .then( ( data ) => {
                        flowDefinition = data;

                        if( flowDefinition.contactFlowContent ) {
                            flowDefinition.contactFlowContent = JSON.parse( flowDefinition.contactFlowContent );
                        } else {
                            flowDefinition.contactFlowContent = JSON.parse( flowDefinition.ContactFlowModuleContent );
                        }

                        prepareForDiagram( flowDefinition );
                    } );
}

let instantiationTimer;
function prepareForDiagram( flowDefinitionParam ) {
    let flowDesignerLayoutDiv = document.getElementById( "flow-designer-layout" );
    let helpImproveText = document.querySelectorAll( "picasa-button[size='small']" );
    if( ! flowDesignerLayoutDiv && ( ! helpImproveText || helpImproveText.length == 0 ) ) {
        // button not created, try again in 2 secs
        instantiationTimer = setTimeout( () => {
            prepareForDiagram( flowDefinitionParam );
        }, 2000 );
        return;
    }
    clearTimeout( instantiationTimer );

    let containerToAddButton = flowDesignerLayoutDiv ?? helpImproveText[ 0 ].parentNode;

    let viewFlowInnerButton = document.createElement( "button" );
    viewFlowInnerButton.setAttribute( "id", "toggleFlowButton" );
    viewFlowInnerButton.setAttribute( "type", "button" );
    viewFlowInnerButton.setAttribute( "style", "background-color: blueviolet!important; color: white!important; " );
    viewFlowInnerButton.innerText = "View Flow";
    
    containerToAddButton.insertBefore( viewFlowInnerButton, containerToAddButton.firstChild );

    // viewFlowInnerButton.setAttribute( "style", "background-color: blueviolet!important; color: white!important; " );

    viewFlowInnerButton.addEventListener( "click", function() { 
        showDiagram( flowDefinitionParam ); 
    } );
}

function showDiagram( flowDefinitionParam ) {
    let toggleFlowButton = document.getElementById( "toggleFlowButton" );
    let flowIframe = document.getElementById( "flowIframe" );
    if( toggleFlowButton.innerText !== "View Flow" ) {
        toggleFlowButton.innerText = "View Flow";
        if( flowIframe ) {
            flowIframe.style.display = "none";
        }
        return;
    }

    toggleFlowButton.innerText = "Hide Flow";

    if( ! flowIframe ) {
        let designerLayout = document.getElementById( "flow-designer-layout" );
        // append iframe
        let popupSrc = chrome.runtime.getURL( "popup.html" );
        flowIframe = document.createElement( "iframe" );
        flowIframe.setAttribute( "id", "flowIframe" );
        flowIframe.style.position = "absolute";
        flowIframe.style.top = "110px";
        flowIframe.style.left = "60px";
        flowIframe.style.zIndex = "999";
        flowIframe.setAttribute( "width", designerLayout.offsetWidth );
        flowIframe.setAttribute( "height", designerLayout.offsetHeight );
        // flowIframe.style.marginLeft = "5rem";
        flowIframe.src = popupSrc;
        designerLayout.appendChild( flowIframe );
    } else {
        flowIframe.style.display = "block";
    }

    // flowIframe.focus();


    instantiationTimer = setTimeout( () => {
        clearTimeout( instantiationTimer );
        chrome.runtime.sendMessage( { flow: flowDefinitionParam } );
    }, 1000 );
    
}