// checks whether the right page is open
// then fetches session id from cookie
// then calls tooling API to get flow definition
// then creates mouse over event handlers on each of the flow elements
// the handlers will display a tooltip with information from the element found in the flow definition

const GETSESSION = "getSession";

let sessionId, flowDefinition;


// ( function() {

// only execute event setup if within the right page
let url = location.href;
if( url.includes( '/contact-flows/' ) ) {
    // get session from background script
    let getHostMessage = { message: GETSESSION
        , url: location.protocol + '//' + location.host 
    };
    chrome.runtime.sendMessage( getHostMessage, resultData => {
        // console.log( resultData );
        sessionId = resultData;

        // now that session is available, get flow definition
        let response = getFlowDefinition( sessionId );
    } );

    // var originalAddEventListener = EventTarget.prototype.addEventListener;

    // EventTarget.prototype.addEventListener = function( eventName, eventHandler ) {
    //     if( eventName === 'mousemove' ) {
    //         // add the custom handler
    //         originalAddEventListener.call( this, eventName, function( event ) {
    //             // custom behavior
                
    //             // Executing the original handler
    //             eventHandler( event );

    //             console.log( event );
    //         });

    //     } else {
    //         // For non-canvas move events or non-move canvas events.
    //         originalAddEventListener.call( this, eventName, eventHandler );
    //     }
    // };

}

function getFlowDefinition( sessionId ) {
    // get flow definition
    let params = new URLSearchParams( location.search );
    let id = params.get( "id" ); 
    let endpoint = location.protocol + "//" + location.host + "/contact-flows/api/flows?version=V2&contactFlowArn=" + id;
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

                        // console.log( flowDefinition.name );
                        // console.log( flowDefinition.description );
                        // console.log( JSON.parse( flowDefinition.contactFlowContent ) );
                        flowDefinition.contactFlowContent = JSON.parse( flowDefinition.contactFlowContent );
                        
                        addHoverEventsOnCanvas( flowDefinition );
                    } );
}

let addHoverTimeout;
function addHoverEventsOnCanvas( flowDefinitionParam ) {
    let canvas = document.querySelectorAll( "canvas" );
    if( canvas.length <= 0 ) { 
        // nodes not created, try again in 2 secs
        addHoverTimeout = setTimeout( () => {
            addHoverEventsOnCanvas( flowDefinitionParam );
        }, 2000 );
        return;
    }
    clearTimeout( addHoverTimeout );

    // 2nd canvas is the flow canvas, 1st is minimap
    let flowCanvas = canvas[ 1 ];
    let canvasRect = flowCanvas.getBoundingClientRect();
    let mouseMoveAction = ( event ) => {
        let x = event.clientX - canvasRect.left; 
        let y = event.clientY - canvasRect.top;
        console.log( 'mouse pos on flowCanvas', x, y );
        console.log( '1/2 mouse pos on flowCanvas', x/2, y/2 );

        let metadata = flowDefinitionParam.contactFlowContent.Metadata.ActionMetadata;
        for( const prop in metadata ) {
            let metadataX = metadata[ prop ].position.x;
            let metadataY = metadata[ prop ].position.y;
            console.log( 'metadata pos for ' + prop, metadataX, metadataY );
        }
    };

    flowCanvas.addEventListener( 'mousemove', mouseMoveAction, true );

    // flowCanvas.addEventListener( 'mousemove', function( event ) {
    //     let x = event.clientX - canvasRect.left; 
    //     let y = event.clientY - canvasRect.top;
    //     console.log( 'mouse pos on flowCanvas', x, y );

    //     let metadata = flowDefinition.contactFlowContent.Metadata.ActionMetadata;
    //     for( const prop in metadata ) {
    //         let metadataX = metadata[ prop ].position.x;
    //         let metadataY = metadata[ prop ].position.y;
    //         console.log( 'metadata pos for ' + prop, metadataX, metadataY );
    //     }

    //     // console.log( 'mousemove event', event.screenX, event.screenY, event.clientX, event.clientY );

    //     // let pixelData = flowCanvas.getContext('2d').getImageData( event.offsetX, event.offsetY, 10, 10).data;
    //     // console.log( 'pixelData', pixelData );
  

    //  }, true ); // true = event in the capturing phase, before canvas handler
}


// } ) ();