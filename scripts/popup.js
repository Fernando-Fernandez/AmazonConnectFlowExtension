// set default dimensions
const SPACE_INCREASE_FACTOR = 1.25; // from 1.2
const RECT_PADDING = 0;
const MAX_RECT_WIDTH = 220;
const FONT_WIDTH = 6;
const HEADER_FONT_WIDTH = 9;
const WORD_WRAP_LIMIT = Number( MAX_RECT_WIDTH / FONT_WIDTH ) - 1;
const LINE_WORD_WRAP_LIMIT = 140;
const FONT_HEIGHT = 17;
const SVG_NAMESPACE_URI = "http://www.w3.org/2000/svg";
const HEADER_HEIGHT = 25;
const SUCCESS_LINE_COLOR = "lightgreen";
const ERROR_LINE_COLOR = "#ffb3b3"; //was "lightcoral";
const NORMAL_LINE_COLOR = "silver";
const SUCCESS_TEXT_COLOR = "green";
const ERROR_TEXT_COLOR = "red";
const NORMAL_TEXT_COLOR = "dimgray";
const LINE_TEXT_OFFSET_X = 45;
const LINE_TEXT_OFFSET_Y = 20;
const OFFSET_DUPLICATE_LINE_X = 5;
const OFFSET_DUPLICATE_LINE_Y = 10;
const OFFSET_TEXT_TO_LINE_Y = -5;
const OFFSET_FACTOR_PER_REPEATED_LINE = 12;
const MIN_DISTANCE_BETWEEN_RECTS = MAX_RECT_WIDTH + 10;
const TOP = "top", BOTTOM = "bottom", LEFT = "left", RIGHT = "right";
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
const KEY = 'hashedKey';
const DEFAULT_PROMPT = "Please examine the Amazon Connect contact flow described below, \
say what the entire flow's purpose seems to be, list the possible outcomes of this flow, \
identify decision-making elements then \
make improvement suggestions for any potential issues you identify.";

// wire button events
document.getElementById( "zoomIn" ).addEventListener( 'click', function() { zoomIn(); } );
document.getElementById( "zoomOut" ).addEventListener( 'click', function() { zoomOut(); } );
document.getElementById( "printSvg" ).addEventListener( 'click', function() { printSvg(); } );
document.getElementById( "save" ).addEventListener( 'click', function() { save(); } );

document.getElementById( "flow" ).addEventListener( 'dblclick', function() { 
    zoomIn(); 
    document.getElementById( "theSvg" ).scrollTo( 0, 1000 );
} );

document.getElementById( "setKey" ).addEventListener( 'click', function() { setKey(); } );

chrome.runtime.onMessage.addListener(
    function( request, sender, sendResponse ) {
        if( request.flow ) {
            setFlow( request.flow, request.type );
        }
    }
);

// var openFile = function(event) {
//     var input = event.target;
  
//     var reader = new FileReader();
//     reader.onload = function() {
//         var text = reader.result;
//         setFlow( JSON.parse( text ) );
//     };
//     reader.readAsText(input.files[0]);
// };

// setFlow( flowDefinition );

function setFlow( flowDefinition, displayType ) {
    // console.log( displayType );
    let contactFlowContent = flowDefinition.contactFlowContent;
    let startAction = contactFlowContent?.StartAction;

    // collect element positions in a map
    let actionPosMap = new Map();
    for( attribute in contactFlowContent.Metadata?.ActionMetadata ) {
        actionPosMap.set( attribute, contactFlowContent.Metadata.ActionMetadata[ attribute ] );
    }

    // link positions and elements
    let actionArray = contactFlowContent.Actions;
    let actionMap = new Map();
    let idCounterToIdentifierMap = new Map();
    let idCounter = 1;
    let firstIdentifier;
    actionArray.forEach( action => {
        let actionPos = actionPosMap.get( action.Identifier );
        
        action.StartAction = ( action.Identifier === startAction );

        if( firstIdentifier == undefined ) {
            firstIdentifier = action.Identifier;
        }

        action.idCounter = idCounter;
        idCounter++;

        if( action.StartAction && action.idCounter != 1 ) {
            // switch idCounter
            actionMap.get( firstIdentifier ).idCounter = action.idCounter;
            action.idCounter = 1;
        }
        
        actionMap.set( action.Identifier, { ...action, ...actionPos } );
        idCounterToIdentifierMap.set( action.idCounter, action.Identifier );
    } );

    // sort by idCounter
    actionMap = new Map( [ ...actionMap.entries() ].sort( ( a, b ) => a[ 1 ].idCounter - b[ 1 ].idCounter ) );

    // check prior SVG
    let previousSvg = document.getElementById( "theSvg" );
    if( previousSvg ) {
        previousSvg.remove();
    }

    // define name/description
    let flowName = flowDefinition.name ?? flowDefinition.ContactFlowModuleName;
    if( flowDefinition.ContactFlowModuleContent ) {
        flowName = 'Module:  ' + flowName;
    } else {
        flowName = 'Contact flow:  ' + flowName;
    }
    let flowDescription = flowDefinition.description ?? flowDefinition.ContactFlowModuleDescription;

    // display diagram SVG or definition table
    let flowDivElement = document.getElementById( "flow" );
    let flowButtonBar = document.getElementById( "flowButtonBar" );
    let gptBar = document.getElementById( "gpt" );
    let flowExplainer = document.getElementById( "flowExplainer" );
    let flowSvg = document.getElementById( "theSvg" );
    let flowTableContainer = document.getElementById( "flowTableContainer" );
    if( displayType === "Flow Definition" ) {
        if( flowButtonBar ) {
            flowButtonBar.style.display = "none";
        }
        if( flowSvg ) {
            flowSvg.style.display = "none";
        }
        if( gptBar ) {
            gptBar.style.display = "block";
        }
        if( flowExplainer ) {
            flowExplainer.style.display = "block";
        }

    } else {
        flowButtonBar.style.display = "block";
        if( gptBar ) {
            gptBar.style.display = "none";
        }
        if( flowExplainer ) {
            flowExplainer.style.display = "none";
        }
        
        flowSvg = getNewSVG( flowName, flowDescription );
        if( flowTableContainer ) {
            flowTableContainer.style.display = "none";
        }

        // add SVG to the document
        flowDivElement.appendChild( flowSvg );
    }

    // generate itemized description of the flow
    let stepByStepMDTable = `${flowName}\nDescription: ${flowDescription}\n\n`
                        + '|Element id|Type|Parameters|Success element id|Condition|Condition element id|\n'
                        + '|-|-|-|-|-|-|\n';
    for( const [ identifier, action ] of actionMap ) {
        let elementDescription = getFullDescription( action );
        action.elementDescription = elementDescription;

        let id = action.Identifier;
        let nextId = action.Transitions?.NextAction;
        nextId = ( nextId == undefined ? "" : nextId );

        let type = ACTION_TYPE_MAP.get( action.Type ) ?? action.Type;
        type = ( action.StartAction ? "START: " : "" ) + type;

        elementDescription = elementDescription.replaceAll( "|", '/' );

        let elementRowPrefix = `|${ id }|${ type }|${ elementDescription }|${ nextId }|`;

        // check identifier is not a guid fe202311-acda-43ca-9304-7039d8511fe9
        if( ! action.Identifier.match( /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/ ) ) {
            type = action.Identifier + ": " + type;
        }

        action.typeDescription = type;

        let transitionArray = [];
        if( action.Transitions?.Conditions ) {
            transitionArray.push( ...action.Transitions.Conditions );
        }
        if( action.Transitions?.Errors ) {
            transitionArray.push( ...action.Transitions.Errors );
        }

        // add different attributes depending on type of transition/link
        action.transitionArray = transitionArray.map( ( v, i ) => {
                                    if( v.ErrorType ) {
                                        return { 
                                            "Text": v.ErrorType
                                            , "NextAction": v.NextAction
                                            , "ErrorType": v.ErrorType
                                            , "Type": "Error" 
                                        };
                                    }
                                    const condition = `${v.Condition?.Operator} ${v.Condition?.Operands}`;
                                    return { 
                                        "Text": condition
                                        , "NextAction":  v.NextAction
                                        , "Condition": condition
                                        , "Type": "Condition" 
                                    };
                                } );

        action.transitionArray.forEach( v => {
            let lineText = v.Text;
            let innerNextId = "";
            if( v.NextAction != undefined ) {
                innerNextId = v.NextAction;
            }
            let nextAction = actionMap.get( innerNextId );
            if( nextAction != undefined && nextAction.typeDescription ) {
                nextAction = ` (${nextAction.typeDescription})`;
            } else {
                nextAction = '';
            }

            // avoid repeating the element data in the table after the first row
            stepByStepMDTable += elementRowPrefix + `${ lineText }|${ innerNextId }${ nextAction }|\n`;
            elementRowPrefix = '|||||';

            // // below may be incomplete until the main loop is complete
            // let tgtRectangle = actionMap.get( v.NextAction )?.rectangle;
        } );

        if( action.transitionArray.length <= 0 ) {
            stepByStepMDTable += elementRowPrefix + `||\n`;
        }
    }

    // replace all identifiers with the corresponding idCounter
    for( const [ identifier, action ] of actionMap ) {
        stepByStepMDTable = stepByStepMDTable.replaceAll( identifier, action.idCounter );
    }

    // console.log( stepByStepMDTable );

    if( displayType === "Flow Definition" ) {
        if( flowTableContainer ) {
            flowTableContainer.remove();
        }
        flowTableContainer = document.createElement( "DIV" );
        flowTableContainer.setAttribute( "id", "flowTableContainer" );

        let addAnchorFunction = function ( entireMatch, capturedStr ) {
            return `<tr><td><a id="${capturedStr}" >${capturedStr}</a></td>`;
        }
        let addLinkFunction = function ( entireMatch, capturedStr ) {
            let content = entireMatch.replaceAll( /<\/?td>/gi, '' );

            let testDigits = parseInt( capturedStr );
            if( ! testDigits ) {
                return entireMatch;
            }

            let identifier = idCounterToIdentifierMap.get( testDigits );
            let nextAction = actionMap.get( identifier );
            if( nextAction != undefined && nextAction.typeDescription ) {
                nextAction = ` (${nextAction.typeDescription})`;
            } else {
                nextAction = '';
            }
            return `</td><td><a href="#${testDigits}" >${content}${nextAction}</a></td>`;
        }

        let table = '<br /><table id="flowTable"><thead>' + stepByStepMDTable
                            .replaceAll( "/", "<br />" )
                            .replaceAll( "|\n|-|-|-|-|-|-|\n|", "</td></tr></head><tbody><tr><td>" )
                            .replaceAll( "|\n", "</td></tr>" )
                            .replaceAll( "</td></tr>|", "</td></tr>\n<tr><td>" )
                            .replaceAll( "\n|", "<tr><td>" )
                            .replaceAll( "|", "</td><td>" )
                            .replaceAll( /(?:<tr><td>)(\d+?)(?:<\/td>)/gi, addAnchorFunction )
                            .replaceAll( /(?:<\/td><td>)(\d+?( \(.*?\))?)(?:<\/td>)/gi, addLinkFunction )
                            .replaceAll( "<td> <br /> ", "<td>" )
                            .replaceAll( 'Flow:', '<span style="font-weight: bold;">Flow:</span>' )
                            .replaceAll( 'Module:', '<span style="font-weight: bold;">Module:</span>' )
                            .replaceAll( '\nDescription:', '\n<br /><span style="font-weight: bold;">Description:</span>' )
                             + '</tbody></table><br />';
        flowTableContainer.innerHTML = table;

        // add SVG to the document
        flowDivElement.appendChild( flowTableContainer );

        const spinner = document.getElementById( "spinner" );
        spinner.style.display = "inline-block";
        let responseSpan = document.getElementById( "response" );
        responseSpan.innerText = '';

        const errorSpan = document.getElementById( "error" );
        let storedKey = localStorage.getItem( KEY );
        if( ! storedKey ) {
            spinner.style.display = "none";
            responseSpan.innerText = '';
            errorSpan.innerText = "Please set an OpenAI key!";
            return;
        }
    
        let encodedKey = JSON.parse( storedKey );
        let keyArray = [];
        Object.keys( encodedKey ).forEach( idx => keyArray.push( encodedKey[ idx ] ) );
        let intArray = new Uint8Array( keyArray );
        let dec = new TextDecoder();
        let openAIKey = dec.decode( intArray );

        if( ! openAIKey ) {
            return;
        }
    
        responseSpan.innerText = 'Asking GPT to explain current flow...';

        let dataObject = { 
            currentURL: window.location.href, 
            resultData: stepByStepMDTable, 
            prompt: DEFAULT_PROMPT
            //"Please examine the Amazon Connect contact flow described below and say what the entire flow's purpose seems to be, identify potential issues if you found any and make improvement suggestions."
        };
        sendToGPT( dataObject, openAIKey );

        return;
    }

    // create rectangles for each flow element
    let minX = 9999999, minY = 9999999, maxX = 0, maxY = 0;
    for( const [ identifier, action ] of actionMap ) { 
        if( action.position?.x == undefined ) {
            continue;
        }

        let description = action.elementDescription;
        let type = action.typeDescription;

        let x = action.position.x * SPACE_INCREASE_FACTOR;
        let y = action.position.y * SPACE_INCREASE_FACTOR;

        // keep track of dimensions of flow to set viewbox later
        maxX = Math.max( x, maxX );
        maxY = Math.max( y, maxY );
        minX = Math.min( x, minX );
        minY = Math.min( y, minY );

        // create rectangles for headers of each flow element
        let headerRect = getNewRect( x, y );
        headerRect.setAttribute( "height", HEADER_HEIGHT );
        headerRect.setAttribute( "class", "headerRect" );
        headerRect.setAttribute( "identifier", action.Identifier );

        // adjust header text to fit header rectangle
        let headerText = getNewText( x, y );
        headerText.textContent = type;
        let headerTextLength = Math.min( type.length * HEADER_FONT_WIDTH, MAX_RECT_WIDTH - 20 );
        headerText.setAttribute( "textLength", headerTextLength );
        headerText.setAttribute( "lengthAdjust", "spacingAndGlyphs" );

        // position next rectangle below header
        let descriptionRectY = y + HEADER_HEIGHT;

        let rect = getNewRect( x, descriptionRectY );

        let text = getNewText( x, descriptionRectY );

        let textRows = 0;
        if( description ) {
            // determine how many rows to word wrap the description
            let rows = wordWrapTextIntoRows( description, WORD_WRAP_LIMIT );
            textRows = rows.length;
            // create tspans for each row
            for( let i = 0; i < rows.length; i++ ) {
                let currentRow = rows[ i ];
                // create tspan
                const textRowY = i * FONT_HEIGHT + descriptionRectY + 15;
                let tspan = getNewTspan( x + 10, textRowY, currentRow );
                text.appendChild( tspan );
            }
        }

        // set rect height to fit the word wrapped text
        let rectHeight = Math.max( textRows * FONT_HEIGHT + 7, 20 );
        rect.setAttribute( "height", rectHeight );
        rect.setAttribute( "identifier", action.Identifier );

        // store coordinates
        action.rectangle = {
            "x": x,
            "y": y,
            "width": MAX_RECT_WIDTH,
            "height": rectHeight + HEADER_HEIGHT, 
            "x2": x + MAX_RECT_WIDTH, 
            "y2": y + rectHeight + HEADER_HEIGHT, 
            "outgoingRight": 0,
            "outgoingBottom": 0,
            "outgoingTop": 0,
            "incomingLeft": 0,
            "incomingBottom": 0,
            "incomingTop": 0
        };

        // update the SVG height to fit all elements so far
        maxY = Math.max( descriptionRectY + rectHeight + 10, maxY );

        // group the header + text with the rectangles
        let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
        g.setAttribute( "identifier", action.Identifier );
        g.appendChild( headerRect );
        g.appendChild( headerText );
        g.appendChild( rect );

        if( description ) {
            g.appendChild( text );
        }

        flowSvg.appendChild( g );
    }

    // reposition viewBox to encompass all flow elements
    flowSvg.setAttribute( "viewBox", `${minX - 10} ${minY - 50} ${maxX + MAX_RECT_WIDTH - minX + 20} ${maxY - minY + 70}` );

    // create centered title
    let middleTitleX = minX + ( maxX + MAX_RECT_WIDTH - minX ) / 2;
    let title = getNewText( middleTitleX, minY - 40 );
    title.textContent = flowName;
    title.setAttribute( "class", "title" );
    title.setAttribute( "style", "text-anchor: middle;" );
    flowSvg.appendChild( title );

    // add description if available
    if( flowDescription ) {
        let description = getNewText( middleTitleX, minY - 20 );
        description.textContent = flowDescription;
        description.setAttribute( "class", "smallText" );
        description.setAttribute( "style", "text-anchor: middle; stroke: dimgray;" );
        flowSvg.appendChild( description );
    }

    // draw transitions/links between elements
    for( const [ key, action ] of actionMap ) {
        // let id = action.Identifier;
        let nextId = action.Transitions?.NextAction;
        let nextIdLineAlreadyDrawn = false;

        // get coordinates from source element
        let srcRectangle = action.rectangle;

        let transitionArray = action.transitionArray;

        // draw lines for errors if any
        transitionArray.forEach( v => {
            let lineText = v.Text;

            let defaultLineColor = ( v.Type === "Error" ? ERROR_LINE_COLOR : NORMAL_LINE_COLOR );
            let lineColor = ( v.NextAction != nextId ? defaultLineColor : SUCCESS_LINE_COLOR );

            let defaultTextColor = ( v.Type === "Error" ? ERROR_TEXT_COLOR : NORMAL_TEXT_COLOR );
            let textColor = ( v.NextAction != nextId ? defaultTextColor : SUCCESS_TEXT_COLOR );

            let tgtRectangle = actionMap.get( v.NextAction )?.rectangle;

            // get start and ending coordinates of the lines that should link the rectangles
            let coords = getCoordinatesBetweenRects( srcRectangle, tgtRectangle );
            let line = getNewPolyLineWithCoordinates( coords, actionMap );
            line.setAttribute( "stroke", lineColor );

            nextIdLineAlreadyDrawn = ( v.NextAction == nextId );

            // // set text to middle point of the line
            // let textPositionX = coords.textPositionX;
            // // if text is overwriting the rectangle, move it to the left
            // if( coords.x2 - coords.textPositionX < 40 
            //         && Math.abs( coords.y2 - coords.y1 ) > 10 ) {
            //     textPositionX = coords.textPositionX - 40;
            // }
            // let textPositionY = coords.textPositionY + 13;

            // add text to the error line
            let textElement = getNewText( coords.textPositionX, coords.textPositionY );
            textElement.setAttribute( "class", "smallText" );
            textElement.setAttribute( "stroke", textColor );
            textElement.setAttribute( "fill", textColor );

            let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
            g.appendChild( line );
            g.appendChild( textElement );
            g.setAttribute( "class", "polyline" );
            flowSvg.appendChild( g );

            // word wrap condition text if line is too short
            // and there is not enough vertical space
            let textLimit = LINE_WORD_WRAP_LIMIT;
            if( Math.abs( coords.x2 - coords.x1 ) <= LINE_WORD_WRAP_LIMIT
                    && Math.abs( coords.y2 - coords.y1 ) <= LINE_WORD_WRAP_LIMIT ) {
                textLimit = coords.xDistanceInLetters;
            }
            let rows = wordWrapTextIntoRows( lineText, textLimit );

            // create tspans for each row
            for( let i = 0; i < rows.length; i++ ) {
                let currentRow = rows[ i ];
                // create tspan
                const textRowY = i * FONT_HEIGHT + coords.textPositionY + OFFSET_TEXT_TO_LINE_Y;
                let tspan = getNewTspan( coords.textPositionX, textRowY, currentRow );
                tspan.setAttribute( "fill", textColor );
                textElement.appendChild( tspan );
            }
        } );

        if( ! nextId ) {
            continue;
        }

        if( nextIdLineAlreadyDrawn ) {
            continue;
        }

        // draw line for default path
        let tgtRectangle = actionMap.get( nextId )?.rectangle;

        // get start and ending coordinates of the lines that should link the rectangles
        let coords = getCoordinatesBetweenRects( srcRectangle, tgtRectangle );

        let line = getNewPolyLineWithCoordinates( coords, actionMap );
        line.setAttribute( "stroke", SUCCESS_LINE_COLOR );

        let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
        g.appendChild( line );
        g.setAttribute( "class", "polyline" );
        flowSvg.appendChild( g );
    }
}

function getNewSVG( flowName, flowDescription ) {
    let flowSvg = document.createElementNS( SVG_NAMESPACE_URI, "svg" );
    flowSvg.setAttribute( "id", "theSvg" );
    flowSvg.setAttribute( "name", flowName );
    flowSvg.setAttribute( "definition", flowDescription );
    flowSvg.setAttribute( "stroke", "darkGray" );
    flowSvg.setAttribute( "style", "overflow: scroll; width: 100%;" );

    // add CSS
    const svgCSS = document.createElementNS( SVG_NAMESPACE_URI, "style" );
    svgCSS.textContent = ".text { font: bold 16px sans-serif; fill: dimgray; stroke: dimgray; dominant-baseline: middle; text-anchor: start; }"
        + ".smallText { font-size: 12px; font-family: sans-serif; text-anchor: middle;  }"
        + " .tspan { font: normal 12px sans-serif; }"
        + " .rect { fill: whiteSmoke; }"
        + " .headerRect { fill: lightGray; }"
        + " .title { font: bold 20px sans-serif; }"
        + " .polyline polyline { stroke-width: 3px; fill: none; stroke-linejoin: round; }"
        + " .polyline:hover polyline { stroke-width: 5px; }"
        + " .polyline:hover tspan { font-weight: bold; font-size: 13px; }";
    flowSvg.appendChild( svgCSS );

    // add marker for the arrows
    const defs = document.createElementNS( SVG_NAMESPACE_URI, "defs" );
    const marker = document.createElementNS( SVG_NAMESPACE_URI, "marker" );
    marker.setAttribute( "id", "arrow" );
    marker.setAttribute( "viewBox", "0 0 10 10" );
    marker.setAttribute( "refX", "10" );
    marker.setAttribute( "refY", "5" );
    marker.setAttribute( "markerWidth", "4" );
    marker.setAttribute( "markerHeight", "4" );
    marker.setAttribute( "orient", "auto-start-reverse" );
    const path = document.createElementNS( SVG_NAMESPACE_URI, "path" );
    path.setAttribute( "d", "M 0 0 L 10 5 L 0 10 z" );
    marker.appendChild( path );
    defs.appendChild( marker );
    flowSvg.appendChild( defs );

    // temporary set view
    flowSvg.setAttribute( "viewBox", `0 0 1000 1000` );

    return flowSvg;
}

function getCoordinatesBetweenRects( srcRectangle, tgtRectangle ) {
    // get start and ending coordinates of the lines that should link the rectangles
    if( ! tgtRectangle ) {
        tgtRectangle = srcRectangle;
    }
    // determine coordinates of link
    let x1, y1, x2, y2, sourceDirection, targetDirection, textPositionX, textPositionY;
    const HALF_WIDTH = ( MAX_RECT_WIDTH / 2 );
    const OFFSET = 10;

    let verticalOffset = tgtRectangle.y - srcRectangle.y2;
    let horizontalOffset = tgtRectangle.x - srcRectangle.x - HALF_WIDTH;
    if( verticalOffset >= 15 ) {
        // src is above tgt, link bottom of src to tgt
        sourceDirection = BOTTOM;
        x1 = srcRectangle.x + HALF_WIDTH - 40;
        y1 = srcRectangle.y2;

        // decide where to link tgt
        if( horizontalOffset >= 15 ) {
            // if tgt is below but to the right of src, link to the left of tgt
            targetDirection = LEFT;
            // point line to the left of tgt
            x2 = tgtRectangle.x;
            y2 = tgtRectangle.y + OFFSET;
            
            textPositionX = parseInt( ( x2 + x1 ) / 2 );
            textPositionY = y2;

        } else {
            // if tgt is straight below src, link to the top of tgt
            targetDirection = TOP;
            if( x1 >= tgtRectangle.x && x1 <= tgtRectangle.x2 ) {
                // if line is already above tgt, keep line straight
                x2 = x1;
            } else {
                // point line to the middle of tgt
                x2 = tgtRectangle.x + OFFSET; //HALF_WIDTH;
            }
            y2 = tgtRectangle.y;
            
            textPositionX = parseInt( ( x2 + x1 ) / 2 );
            textPositionY = parseInt( ( y2 + y1 ) / 2 );
        }

    } else {
        // src is below tgt or too close to top of tgt
        // check if src is to the right of tgt
        if( tgtRectangle.x - srcRectangle.x - MAX_RECT_WIDTH < 0 ) {
            // link top of src to bottom of tgt
            sourceDirection = TOP;
            targetDirection = BOTTOM;
            x1 = srcRectangle.x + HALF_WIDTH - 40;
            y1 = srcRectangle.y;
            if( x1 >= tgtRectangle.x && x1 <= tgtRectangle.x2 ) {
                // if line is already above tgt, keep line straight
                x2 = x1;
            } else {
                // point line to the middle of tgt
                x2 = tgtRectangle.x + OFFSET; //HALF_WIDTH;
            }
            y2 = tgtRectangle.y2;

            textPositionX = parseInt( ( x2 + x1 ) / 2 );
            textPositionY = parseInt( ( y2 + y1 ) / 2 );

        } else {
            // src is to the left of tgt, link right of src to left of tgt
            sourceDirection = RIGHT;
            targetDirection = LEFT;
            x1 = srcRectangle.x2;
            // start line at a height that matchs both rects
            y1 = Math.min( Math.max( srcRectangle.y + 10, tgtRectangle.y + 5 ), srcRectangle.y2 );
            x2 = tgtRectangle.x;
            if( y1 >= tgtRectangle.y && y1 <= tgtRectangle.y2 ) {
                // if line started already pointing to tgt, keep line straight
                y2 = y1;
            } else {
                // point line to the middle of tgt
                y2 = tgtRectangle.y + ( tgtRectangle.height / 2 );
            }
            
            textPositionX = parseInt( ( x2 + x1 ) / 2 );
            textPositionY = parseInt( ( y2 + y1 ) / 2 );
        }
    }

    // adjust position of line depending on how many outgoing lines
    if( sourceDirection == TOP || sourceDirection == BOTTOM ) {
        let horizontalAdjustment;
        if( sourceDirection == TOP ) {
            horizontalAdjustment = 10 * srcRectangle.outgoingTop;
            srcRectangle.outgoingTop ++;
        }
        if( sourceDirection == BOTTOM ) {
            horizontalAdjustment = 10 * srcRectangle.outgoingBottom;
            srcRectangle.outgoingBottom ++;
        }
        x1 += horizontalAdjustment;
        textPositionX += horizontalAdjustment;
    }
    if( sourceDirection == RIGHT ) {
        const VERTICAL_ADJUSTMENT = 8 * srcRectangle.outgoingRight;
        srcRectangle.outgoingRight ++;
        y1 += VERTICAL_ADJUSTMENT;
        textPositionY += VERTICAL_ADJUSTMENT;
    }
    
    // adjust position of line depending on how many incoming lines
    if( targetDirection == TOP || targetDirection == BOTTOM ) {
        let horizontalAdjustment;
        if( targetDirection == TOP ) {
            horizontalAdjustment = 10 * tgtRectangle.incomingTop;
            tgtRectangle.incomingTop ++;
        }
        if( targetDirection == BOTTOM ) {
            horizontalAdjustment = 10 * tgtRectangle.incomingBottom;
            tgtRectangle.incomingBottom ++;
        }
        x2 += horizontalAdjustment;
        textPositionX += horizontalAdjustment;
    }
    if( targetDirection == LEFT ) {
        const VERTICAL_ADJUSTMENT = 8 * tgtRectangle.incomingLeft;
        tgtRectangle.incomingLeft ++;
        y2 += VERTICAL_ADJUSTMENT;
        textPositionY += VERTICAL_ADJUSTMENT;
    }

    // from top to bottom/right to left adjust position of text to not overlap
    if( sourceDirection == BOTTOM && targetDirection == TOP ) {
        textPositionY += 10 * srcRectangle.outgoingBottom + 15;
    }
    if( sourceDirection == TOP && targetDirection == BOTTOM ) {
        textPositionY += 10 * tgtRectangle.incomingBottom + 15;
    }

    textPositionY -= 9;

    // handle rect linking to itself
    if( srcRectangle == tgtRectangle ) {
        sourceDirection = TOP;
        targetDirection = LEFT;
        x1 = srcRectangle.x + HALF_WIDTH - 40;
        y1 = srcRectangle.y;
        x2 = tgtRectangle.x;
        y2 = tgtRectangle.y + 5;
    }

    // calculate middle point and store it
    let xDistanceInLetters = Math.max( 5, Math.abs( x2 - x1 ) / 7 );
    return { x1, y1, x2, y2, textPositionX, textPositionY, xDistanceInLetters, sourceDirection, targetDirection };
}

function getNewPolyLineWithCoordinates( coords, actionMap ) {
    let { x1, y1, x2, y2, textPositionX, textPositionY, sourceDirection, targetDirection } = coords;

    const distanceFromRect = 10;
    let flagLine = false;
    let pathArray = [];
    // begin at the source rect
    pathArray.push( { x: x1, y: y1 } );

    // determine coordinates of polygon line
    // which primary direction to go
    if( ( sourceDirection == TOP && targetDirection == BOTTOM ) 
            || ( sourceDirection == BOTTOM && targetDirection == TOP ) ) {

        // if start and end are not in the same X line should go to the middle point between rects
        if( x1 !== x2 ) {
            // stepped line with text in center
            pathArray.push( { x: x1, y: textPositionY } );
            pathArray.push( { x: x2, y: textPositionY } );
        }
    }

    if( sourceDirection == BOTTOM && targetDirection == LEFT ) {
        // L shaped line with text in center
        pathArray.push( { x: x1, y: y2 } );
    }

    if( sourceDirection == RIGHT && targetDirection == LEFT ) {
        pathArray.push( { x: textPositionX, y: y1 } );
        pathArray.push( { x: textPositionX, y: y2 } );
    }

    // finish at the target rect
    pathArray.push( { x: x2, y: y2 } );

    // adjust each pair of segments around rectangles
    pathArray = moveLinesAroundRects( pathArray, coords, actionMap );

    // concatenate points that make the path
    let previousPoint = pathArray[ 0 ];
    let path = `${previousPoint.x},${previousPoint.y}`;
    for( let i = 1; i < pathArray.length; i++ ) {
        const nextPoint = pathArray[ i ];
        path += ` ${nextPoint.x},${nextPoint.y}`;
    }

    let polyline = document.createElementNS( SVG_NAMESPACE_URI, "polyline" );
    polyline.setAttribute( "points", path );
    if( flagLine ) {
        polyline.setAttribute( "style", "stroke-dasharray: 15 5" );
    }
    polyline.setAttribute( "marker-end", "url(#arrow)" );
    return polyline;
}

function moveLinesAroundRects( pathArray, coords, actionMap ) {
    // adjust segments to not cross any rectangles
    const distanceFromRect = 10;

    let pointCount = pathArray.length - 1;
    let lastPoint = { x1: pathArray[ pointCount ].x, y1: pathArray[ pointCount ].y };
    for( let i = 0; i < pointCount; i++ ) {
        let segment1 = { x1: pathArray[ i ].x, y1: pathArray[ i ].y
                        , x2: pathArray[ i + 1 ].x, y2: pathArray[ i + 1 ].y };
        // 1 = right, -1 = left
        let horizontalDirection1 = Math.sign( segment1.x2 - segment1.x1 );
        // 1 = down, -1 = up
        let verticalDirection1 = Math.sign( segment1.y2 - segment1.y1 );

        let segment2 = { x1: pathArray[ i + 1 ].x, y1: pathArray[ i + 1 ].y };
        let horizontalDirection2, verticalDirection2;
        if( i + 2 < pointCount ) {
            segment2.x2 = pathArray[ i + 2 ].x;
            segment2.y2 = pathArray[ i + 2 ].y;
            // 1 = right, -1 = left
            horizontalDirection2 = Math.sign( segment2.x2 - segment2.x1 );
            // 1 = down, -1 = up
            verticalDirection2 = Math.sign( segment2.y2 - segment2.y1 );
        } else {
            segment2.x2 = segment2.x1;
            segment2.y2 = segment2.y1;
        }

        for( const [ key, action ] of actionMap ) {
            if( action.rectangle?.x == undefined ) {
                continue;
            }
            let rect = action.rectangle;

            // check whether segment1 ends inside a rect
            if( segment1.x2 > rect.x && segment1.x2 < rect.x2 && segment1.y2 > rect.y && segment1.y2 < rect.y2 ) {
                // if segment is horizontal, then bend it around the rect
                if( verticalDirection1 == 0 ) {
                    // stop line right before the rect, bend it again near the top rect corner
                    let newX = ( horizontalDirection1 > 0 ? rect.x - distanceFromRect : rect.x2 + distanceFromRect );
                    pathArray[ i + 1 ] = { x: newX, y: segment1.y2 };
                    let aroundRectY = rect.y - distanceFromRect; //( horizontalDirection1 > 0 ? rect.y - distanceFromRect: rect.y2 + distanceFromRect );
                    pathArray.splice( i + 2, 0, { x: newX, y: aroundRectY } );
                    pathArray.splice( i + 3, 0, { x: segment2.x2, y: aroundRectY } );

                    // adjust text position
                    coords.textPositionX = segment2.x2 + 40;
                    coords.textPositionY = aroundRectY - 9;

                    if( verticalDirection2 == 0 ) {
                        // if 2nd segment is horizontal, then continue bending around the rect
                        // if left to right, bend line at top right corner, else bottom left corner
                        let aroundRectX = ( horizontalDirection1 > 0 ? rect.x2 + distanceFromRect : rect.x - distanceFromRect );
                        // aroundRectY = Math.min( aroundRectY, lastPoint.y1 );
                        pathArray.splice( i + 4, 1 );
                        pathArray.splice( i + 4, 0, { x: aroundRectX, y: aroundRectY } );
                        pathArray.splice( i + 5, 0, { x: aroundRectX, y: segment2.y2 } );
                    }

                } else {
                    // segment is vertical
                    // stop line right before the rect, bend it again near the right rect corner
                    let newY = ( verticalDirection1 > 0 ? rect.y - distanceFromRect : rect.y2 + distanceFromRect );
                    pathArray[ i + 1 ] = { x: segment1.x2, y: newY };
                    let aroundRectX = ( verticalDirection1 > 0 ? rect.x2 + distanceFromRect : rect.x - distanceFromRect );
                    pathArray.splice( i + 2, 0, { x: aroundRectX, y: newY } );
                    pathArray.splice( i + 3, 0, { x: aroundRectX, y: segment1.y2 } );

                    // adjust text position
                    coords.textPositionX = aroundRectX + 40;
                    coords.textPositionY = segment1.y2 - 9;

                    if( horizontalDirection2 == 0 ) {
                        // if 2nd segment is vertical, then continue bending around the rect
                        // if top to bottom, bend line at bottom right corner, else top left corner
                        let aroundRectY = ( verticalDirection1 > 0 ? rect.y2 + distanceFromRect : rect.y - distanceFromRect );
                        pathArray.splice( i + 4, 0, { x: aroundRectX, y: aroundRectY } );
                        pathArray.splice( i + 5, 0, { x: segment2.x1, y: aroundRectY } );
                    }
                }

                break;
            }

            // detect whether segment1 vertically crosses a rect
            if( segment1.x2 > rect.x && segment1.x2 < rect.x2 
                    && ( ( segment1.y1 < rect.y && segment1.y2 > rect.y2 )
                        || ( segment1.y1 > rect.y && segment1.y2 < rect.y2 ) ) ) {
                // console.log( "segment1 vertically crosses a rect" );
                const randomAdjustment = Math.trunc( Math.random() * 15 );
                const adjustedX = randomAdjustment + segment1.x2;
                // stop line right before the rect, bend it again near the right rect corner
                let newY = ( verticalDirection1 > 0 ? rect.y - distanceFromRect - randomAdjustment
                                                    : rect.y2 + distanceFromRect + randomAdjustment );
                pathArray[ i + 1 ] = { x: segment1.x2, y: newY, debug: 'line stopped at rect' };
                let aroundRectX = ( verticalDirection1 > 0 ? rect.x2 + distanceFromRect + randomAdjustment
                                                            : rect.x - distanceFromRect - randomAdjustment );
                pathArray.splice( i + 2, 0, { x: aroundRectX, y: newY, debug: 'line bent toward 1st rect corner' } );
                newY = ( verticalDirection1 > 0 ? rect.y2 + distanceFromRect + randomAdjustment 
                                                : rect.y - distanceFromRect - randomAdjustment );
                pathArray.splice( i + 3, 0, { x: aroundRectX, y: newY, debug: 'line bent around 1st rect corner' } );

                // adjust text position
                coords.textPositionX = aroundRectX + 40;
                coords.textPositionY = segment1.y2 - 9;

                pathArray.splice( i + 4, 0, { x: adjustedX, y: newY } );
                pathArray.splice( i + 5, 0, { x: adjustedX, y: segment1.y2 } );

                // evaluate the adjusted segment to see if it is now hitting another rect
                segment1 = { x1: pathArray[ i ].x, y1: pathArray[ i ].y
                            , x2: pathArray[ i + 1 ].x, y2: pathArray[ i + 1 ].y };
                segment2 = { x1: pathArray[ i + 1 ].x, y1: pathArray[ i + 1 ].y
                            , x2: pathArray[ i + 2 ].x, y2: pathArray[ i + 2 ].y };
                continue;
                // break;
            }
            // detect whether segment1 horizontally crosses a rect
            if( segment1.y2 > rect.y && segment1.y2 < rect.y2 
                    && ( ( segment1.x1 < rect.x && segment1.x2 > rect.x2 )
                        || ( segment1.x1 > rect.x && segment1.x2 < rect.x2 ) ) ) {
                // console.log( "segment1 horizontally crosses a rect" );
                const randomAdjustment = Math.trunc( Math.random() * 15 );
                const adjustedY = randomAdjustment + segment1.y2;
                // stop line right before the rect, bend it again near the top rect corner
                let newX = ( horizontalDirection1 > 0 ? rect.x - distanceFromRect - randomAdjustment
                                                    : rect.x2 + distanceFromRect + randomAdjustment );
                pathArray[ i + 1 ] = { x: newX, y: segment1.y2 };
                let aroundRectY = rect.y - distanceFromRect - randomAdjustment;
                pathArray.splice( i + 2, 0, { x: newX, y: aroundRectY } );
                newX = ( horizontalDirection1 > 0 ? rect.x2 + distanceFromRect + randomAdjustment
                                                    : rect.x - distanceFromRect - randomAdjustment );
                pathArray.splice( i + 3, 0, { x: newX, y: aroundRectY } );

                // adjust text position
                coords.textPositionX = newX + 40;
                coords.textPositionY = adjustedY - 9;

                pathArray.splice( i + 4, 0, { x: newX, y: adjustedY } );
                pathArray.splice( i + 5, 0, { x: segment1.x2, y: adjustedY } );

                // evaluate the adjusted segment to see if it is now hitting another rect
                segment1 = { x1: pathArray[ i ].x, y1: pathArray[ i ].y
                    , x2: pathArray[ i + 1 ].x, y2: pathArray[ i + 1 ].y };
                segment2 = { x1: pathArray[ i + 1 ].x, y1: pathArray[ i + 1 ].y
                    , x2: pathArray[ i + 2 ].x, y2: pathArray[ i + 2 ].y };
                continue;
                // break;
            }

        } // end loop on rectangles
    } // end loop on points

    // text is in middle point of the line
    // if text is overwriting the rectangle, move it to the left
    if( coords.x2 - coords.textPositionX < 40 
            && Math.abs( coords.y2 - coords.y1 ) > 10 ) {
        coords.textPositionX = coords.textPositionX - 40;
    }
    coords.textPositionY = coords.textPositionY + 12;

    return pathArray;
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
    };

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

function removePrefixes( value ) {
    return value.replaceAll( /\$\.(Attributes|External|Lex)?\.?/g, ' ' );
}

function getNewRect( x, y ) {
    let rect = document.createElementNS( SVG_NAMESPACE_URI, "rect" );
    rect.setAttribute( "x", x + RECT_PADDING );
    rect.setAttribute( "y", y + RECT_PADDING );
    rect.setAttribute( "class", "rect" );
    rect.setAttribute( "width", MAX_RECT_WIDTH - RECT_PADDING );
    return rect;
}

function getNewText( x, y ) {
    let text = document.createElementNS( SVG_NAMESPACE_URI, "text" );
    text.setAttribute( "x", x + 10 );
    text.setAttribute( "y", y + 15 );
    text.setAttribute( "class", "text" );
    return text;
}

function getNewTspan( x, y, textContent ) {
    let tspan = document.createElementNS( SVG_NAMESPACE_URI, "tspan" );
    tspan.textContent = textContent;
    tspan.setAttribute( "x", x );
    tspan.setAttribute( "y", y );
    tspan.setAttribute( "class", "tspan" );
    return tspan;
}

function getNewLineWithCoordinates( coords ) {
    let { x1, y1, x2, y2 } = coords;
    // create line with arrow
    let line = getNewLine( x1, y1, x2, y2 );
    line.setAttribute( "marker-end", "url(#arrow)" );
    return line;
}

function getNewLine( x, y, x2, y2 ) {
    let line = document.createElementNS( SVG_NAMESPACE_URI, "line" );
    line.setAttribute( "x1", x );
    line.setAttribute( "y1", y );
    line.setAttribute( "x2", x2 );
    line.setAttribute( "y2", y2 );
    line.setAttribute( "stroke-width", 3 );
    return line;
}

function zoomIn() {
    //console.log( 'zoomIn' );
    let flowSvg = document.getElementById( "theSvg" );
    let flowStyle = flowSvg.getAttribute( "style" );
    //overflow: scroll; width: 200%;
    let width = flowStyle.match( /overflow: scroll; width: ([\d\.]+)%/ )[ 1 ];
    width = parseFloat( width );
    flowSvg.setAttribute( "style", `overflow: scroll; width: ${width * 1.25}%` );
}

function zoomOut() {
    //console.log( 'zoomOut' );
    let flowSvg = document.getElementById( "theSvg" );
    let flowStyle = flowSvg.getAttribute( "style" );
    //overflow: scroll; width: 200%;
    let width = flowStyle.match( /overflow: scroll; width: ([\d\.]+)%/ )[ 1 ];
    width = parseFloat( width );
    flowSvg.setAttribute( "style", `overflow: scroll; width: ${width * 0.8}%` );
}

// function copy() {
//     let flowSvg = document.getElementById( 'theSvg' );
//     var serializedSvg = new XMLSerializer().serializeToString( flowSvg );
//     var encodedData = 'data:image/svg+xml;base64,' + window.btoa( serializedSvg );
//     navigator.clipboard.writeText( encodedData );
// }

function printSvg() {
    let flowSvg = document.getElementById( 'theSvg' );
    window.print( flowSvg );
}

function save() {
    let flowSvg = document.getElementById( 'theSvg' );
    flowSvg.setAttribute( "xmlns", "http://www.w3.org/2000/svg" );
    var svgData = flowSvg.outerHTML;
    var preface = '<?xml version="1.0" standalone="no"?>\r\n';
    var svgBlob = new Blob( [ preface, svgData ], { type: "image/svg+xml;charset=utf-8" } );
    var svgUrl = URL.createObjectURL( svgBlob );
    var downloadLink = document.createElement( "a" );
    downloadLink.href = svgUrl;
    downloadLink.download = flowSvg.getAttribute( "name" ) + '.svg';
    document.body.appendChild( downloadLink );
    downloadLink.click();
    document.body.removeChild( downloadLink );
}

function setKey() {
    const errorSpan = document.querySelector( "#error" );
    errorSpan.innerText = "";

    const openAIKeyInput = document.querySelector( "input#openAIKey" );

    let enc = new TextEncoder();
    let encrypted = enc.encode( openAIKeyInput.value );

    localStorage.setItem( KEY, JSON.stringify( encrypted ) );
}

function sendToGPT( dataObject, openAIKey ) {
    const spinner = document.getElementById( "spinner" );
    const responseSpan = document.getElementById( "response" );
    // const errorSpan = document.getElementById( "error" );
    try {
        if( ! dataObject ) {
            responseSpan.innerText = 'No data received from current page.';
            spinner.style.display = "none";
            return;
        }

        let { currentURL, resultData, prompt } = dataObject;

        if( ! resultData ) {
            responseSpan.innerText = 'No data to send.';
            spinner.style.display = "none";
            return;
        }

        // attempt to retrieve previously stored response
        const cacheKey = JSON.stringify( { currentURL, resultData, prompt } );
        const cachedResponse = sessionStorage.getItem( cacheKey );
        if( cachedResponse ) {
            let parsedCachedResponse = JSON.parse( cachedResponse );

            // only use cached response if newer than 5 min
            let cacheAgeMs = Math.abs( Date.now() - parsedCachedResponse.cachedDate );
            if( cacheAgeMs < 300000 ) {
                // display response 
                responseSpan.innerText = 'OpenAI (cached response): ' + parsedCachedResponse.parsedResponse;
                spinner.style.display = "none";
                return;
            }
        }

        // use parameters recommended for Code Comment Generation
        let temperature = 0.3;  // was 1;
        let top_p = 0.2; // was 1;
        let max_tokens = 900; // was 256 
        let frequency_penalty = 0;
        let presence_penalty = 0;
        let model = 'gpt-3.5-turbo';
        let systemPrompt = 'You are an expert at troubleshooting and explaining Amazon Connect flows.';  // was 'You are a helpful assistant.';

        // replace characters that would invalidate the JSON payload‘
        let data = //`Current page URL ${currentURL}\\n` +
                    resultData.replaceAll( '\n', '\\n ' ).replaceAll( '"', '“' )
                                .replaceAll( '\'', '‘' ).replaceAll( '\\', '\\\\' )
                                .replaceAll( '\t', ' ' ).replaceAll( '   ', ' ' );

        // check size of data and select a bigger model as needed
        if( data.length > 3900 ) {
            // TODO:  check if bigger than 32600 and pick gpt-4-32k

            model = 'gpt-3.5-turbo-16k';
            // truncate data as needed
            if( data.length > 16200 ) {
                data = data.substring( 0, 16200 );
            }
        }

        // build prompt with current page data in a request
        let payload = `{ "model":"${model}","messages":[{"role":"system","content":"${systemPrompt}"},{"role":"user","content":"${prompt} ${data}"}],"temperature": ${temperature},"max_tokens":${max_tokens},"top_p":${top_p},"frequency_penalty":${frequency_penalty},"presence_penalty":${presence_penalty} }`;

        // prepare request
        let url = "https://api.openai.com/v1/chat/completions";
        let xhr = new XMLHttpRequest();
        xhr.open( "POST", url );
        xhr.setRequestHeader( "Content-Type", "application/json" );
        xhr.setRequestHeader( "Authorization", "Bearer " + openAIKey );

        // submit request and receive response
        responseSpan.innerText = 'Waiting for OpenAI response...';
        xhr.onreadystatechange = function () {
            if( xhr.readyState === 4 ) {
                // console.log( xhr.status );
                // console.log( xhr.responseText );
                let open_ai_response = xhr.responseText;
                // console.log( open_ai_response );

                let parsedResponse = JSON.parse( open_ai_response );

                console.log( parsedResponse.usage );

                if( parsedResponse.error ) {
                    parsedResponse = parsedResponse.error.message + ` (${parsedResponse.error.type})`;

                } else {
                    let finishReason = parsedResponse.choices[ 0 ].finish_reason;
                    parsedResponse = parsedResponse.choices[ 0 ].message.content;
                    // The token count of prompt + max_tokens will not exceed the model's context length. 
                    if( finishReason == 'length' ) {
                        parsedResponse = parsedResponse + ' (RESPONSE TRUNCATED DUE TO LIMIT)';
                    }
                }

                // store response in local cache
                const cacheKey = JSON.stringify( { currentURL, resultData, prompt } );
                sessionStorage.setItem( cacheKey, JSON.stringify( { 
                                                cachedDate: Date.now() 
                                                , parsedResponse } ) 
                                        );

                // display response 
                responseSpan.innerText = 'OpenAI: ' + parsedResponse;
                spinner.style.display = "none";
            }
        };

        xhr.send( payload );
    } catch( e ) {
        responseSpan.innerText = e.message;
        spinner.style.display = "none";
    }
}