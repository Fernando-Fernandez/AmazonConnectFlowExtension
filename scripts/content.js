// checks whether the right page is open
// then fetches session id from cookie
// then calls tooling API to get flow definition
// then creates mouse over event handlers on each of the flow Divents
// the handlers will display a tooltip with information from the Divent found in the flow definition

const GETSESSION = "getSession";

let sessionId, flowDefinition;

// only execute event setup if within the right page
let url = location.href;
if( url.includes( '/contact-flows/' ) ) {
    // get session from background script
    let getHostMessage = { message: GETSESSION
        , url: location.protocol + '//' + location.host 
    };
    try {
        chrome.runtime.sendMessage( getHostMessage, resultData => {
            // console.log( resultData );
            sessionId = resultData;

            // now that session is available, get flow definition
            let response = getFlowDefinition( sessionId );
        } );
    } catch( e ) {
        console.error( e.message );
    }

    postLoad();
}

let get_methods = function( obj ) {
    return Object.getOwnPropertyNames( obj ).filter( (item) => {
        try {
            return typeof obj[ item ] === 'function';
        } catch( e ) {
            return false;
        }
    } );
}

let wrap_class = function( item ) {
    let thePrototype = ( item.prototype == undefined ? Object.getPrototypeOf( item ) : item.prototype );
    if( item.thePrototype == undefined ) {
        return;
    }
    let methods = get_methods( item.prototype );
    methods.forEach( ( method_name ) => {
        let original = item.prototype[ method_name ];
        item.prototype[ method_name ] = function ( ...args ) {
            console.log( method_name, ...args );
            let output = original.apply( this, arguments );
            return output;
        }
    } );
}

// wrap_class( window.CanvasRenderingContext2D );

var postLoadTimer = '';
function postLoad() {
    // // let canvasList = document.querySelectorAll( 'canvas' );

    // // if( canvasList.length < 2 ) {
    // if( window.grid == undefined ) {
    //     // nodes not created, try again in 2 secs
    //     postLoadTimer = setTimeout( () => {
    //         postLoad();
    //     }, 2000 );
    //     return;
    // }

    // clearTimeout( postLoadTimer );

    // console.log( 'postLoad executed' );

    // // let theCanvas = canvasList[ 1 ];
    // // const ctx = theCanvas.getContext( "2d" );
    // // wrap_class( ctx );

    // wrap_class( window.grid );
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
                        
                        buildDiagram( flowDefinition );
                    } );
}

function buildDiagram( flowDefinitionParam ) {
    let contactFlowContent = flowDefinitionParam.contactFlowContent;
    let entryPoint = contactFlowContent.Metadata?.entryPointPosition;

    let actionPosMap = new Map();
    for( attribute in contactFlowContent.Metadata?.ActionMetadata ) {
        actionPosMap.set( attribute, contactFlowContent.Metadata.ActionMetadata[ attribute ] );
    }

    let actionArray = contactFlowContent.Actions;
    let actionMap = new Map();
    let jsonFlow = '{ "class": "go.GraphLinksModel","linkFromPortIdProperty": "fromPort","linkToPortIdProperty": "toPort","nodeDataArray": [';
    let jsonFlow2 = '';
    actionArray.forEach( action => {
        let actionPos = actionPosMap.get( action.Identifier );
        actionMap.set( action.Identifier, { ...action, ...actionPos } );

        // {"key":-1, "category":"Start", "loc":"175 0", "text":"Start"},
        let x = actionPos.position?.x ?? 0;
        let y = actionPos.position?.y ?? 0;
        jsonFlow += `{"key":"${action.Identifier}", "loc":"${x} ${y}", "text":"${action.Type}"},`;
        // {"from":1, "to":2, "fromPort":"B", "toPort":"T"},
        jsonFlow2 += `{"from":"${action.Identifier}", "to":"${action.Transitions?.NextAction}", "fromPort":"B", "toPort":"T"},`;
    } );

    jsonFlow = jsonFlow.substring( 0, jsonFlow.length - 1 );
    jsonFlow2 = jsonFlow2.substring( 0, jsonFlow2.length - 1 );
    jsonFlow += '],"linkDataArray": [' + jsonFlow2 + ']}';

    console.log( actionMap );

    console.log( jsonFlow );

    // let popupSrc = chrome.runtime.getURL( "popup.html" );
    // let popupElement = document.createElement( "iframe" );

    // // popupElement.contentWindow.document.open();
    // // popupElement.contentWindow.document.write( popupSrc );
    // // popupElement.contentWindow.document.close();
    // popupElement.style.width = "1280px";
    // popupElement.style.height = "960px";
    // popupElement.style.marginLeft = "5rem";

    // // popupElement.className = "insext-popup";
    // popupElement.src = popupSrc;
    // document.body.appendChild( popupElement );

    // popupElement.focus();



    

    // let w = window.open( '' );
    // let newDoc = w.document.write( diagramPage );

    // let newDiv = w.document.createElement( 'div' );
    // w.document.body.appendChild( newDiv );
    // let newBr = w.document.createElement( 'br' );

    // actionMap.forEach( ( v, k ) => {
    //     let keyText = w.document.createTextNode( k );
    //     newDiv.appendChild( keyText );
    //     newDiv.appendChild( newBr );
    //     let valueText = w.document.createTextNode( v );
    //     newDiv.appendChild( valueText );
    //     newDiv.appendChild( newBr );
    //     newDiv.appendChild( newBr );
    // } );


    // chrome.windows.create( {
    //     url: 'google.com'
    // } );

    // w.document.body.appendChild( w.document.createDivent( 'iframe' ) )
    //         .src = 'data:application/octet-stream;base64,SWYgSSBoYWQgYSBuaWNrbGUgZm9yIGV2ZXJ5IHRpbWUgSSBoYWQgYSBuaWNrbGUsIEknZCBoYXZlIGVhdGVuIHR3aWNlIGFzIG1hbnkgcGlja2xlcy4=';
    // window.open( 'data:application/text;base64,SWYgSSBoYWQgYSBuaWNrbGUgZm9yIGV2ZXJ5IHRpbWUgSSBoYWQgYSBuaWNrbGUsIEknZCBoYXZlIGVhdGVuIHR3aWNlIGFzIG1hbnkgcGlja2xlcy4=' );

    
}