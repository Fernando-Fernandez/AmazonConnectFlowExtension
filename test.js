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
] );

// wire button events
document.getElementById( "zoomIn" ).addEventListener( 'click', function() { zoomIn(); } );
document.getElementById( "zoomOut" ).addEventListener( 'click', function() { zoomOut(); } );
document.getElementById( "printSvg" ).addEventListener( 'click', function() { printSvg(); } );
document.getElementById( "save" ).addEventListener( 'click', function() { save(); } );

document.getElementById( "flow" ).addEventListener( 'dblclick', function() { 
    zoomIn(); 
    document.getElementById( "theSvg" ).scrollTo( 0, 1000 );
} );

// chrome.runtime.onMessage.addListener(
//     function( request, sender, sendResponse ) {
//         if( request.flow ) {
//             setFlow( request.flow );
//         }
//     }
// );

var openFile = function(event) {
    var input = event.target;
  
    var reader = new FileReader();
    reader.onload = function() {
        var text = reader.result;
        setFlow( JSON.parse( text ) );
    };
    reader.readAsText(input.files[0]);
};

// setFlow( flowDefinition );

function setFlow( flowDefinition ) {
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
    actionArray.forEach( action => {
        let actionPos = actionPosMap.get( action.Identifier );
        
        action.StartAction = ( action.Identifier === startAction );
        
        actionMap.set( action.Identifier, { ...action, ...actionPos } );
    } );

    // check prior SVG
    let previousSvg = document.getElementById( "theSvg" );
    if( previousSvg ) {
        previousSvg.remove();
    }

    // instantiate SVG element
    const flowSvg = document.createElementNS( SVG_NAMESPACE_URI, "svg" );
    let flowName = flowDefinition.name ?? flowDefinition.ContactFlowModuleName;
    if( flowDefinition.ContactFlowModuleContent ) {
        flowName = 'Module:  ' + flowName;
    } else {
        flowName = 'Contact flow:  ' + flowName;
    }
    flowSvg.setAttribute( "id", "theSvg" );
    flowSvg.setAttribute( "name", flowName );
    flowSvg.setAttribute( "stroke", "darkGray" );
    flowSvg.setAttribute( "style", "overflow: scroll; width: 100%;" );

    // add CSS
    const svgCSS = document.createElementNS( SVG_NAMESPACE_URI, "style" );
    svgCSS.textContent = ".text { font: bold 16px sans-serif; fill: dimgray; stroke: dimgray; dominant-baseline: middle; text-anchor: left; }"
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

    // add SVG to the document
    let flowElement = document.getElementById( "flow" );
    flowElement.appendChild( flowSvg );

    // temporary set view
    flowSvg.setAttribute( "viewBox", `0 0 1000 1000` );

    // create rectangles for each flow element
    let minX = 9999999, minY = 9999999, maxX = 0, maxY = 0;
    actionMap.forEach( action => {
        let description = getFullDescription( action );
        
        let type = ACTION_TYPE_MAP.get( action.Type ) ?? action.Type;
        type = ( action.StartAction ? "START: " : "" ) + type;

        // check identifier is not a guid fe202311-acda-43ca-9304-7039d8511fe9
        if( ! action.Identifier.match( /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/ ) ) {
            type = action.Identifier + ": " + type;
        }

        let x = action.position.x * SPACE_INCREASE_FACTOR;
        let y = action.position.y * SPACE_INCREASE_FACTOR;

        // keep track of dimensions of flow to set viewbox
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
    } );

    // reposition viewBox to encompass all flow elements
    flowSvg.setAttribute( "viewBox", `${minX - 10} ${minY - 50} ${maxX + MAX_RECT_WIDTH - minX + 20} ${maxY - minY + 70}` );

    // create centered title
    let middleTitleX = minX + ( maxX + MAX_RECT_WIDTH - minX ) / 2;
    let title = getNewText( middleTitleX, minY - 40 );
    title.textContent = flowName;
    title.setAttribute( "class", "title" );
    flowSvg.appendChild( title );

    // draw transitions/links between elements
    for( const [ key, action ] of actionMap ) {
        let id = action.Identifier;
        let nextId = action.Transitions.NextAction;
        let nextIdLineAlreadyDrawn = false;

        // get coordinates from source element
        let srcRectangle = action.rectangle;

        let transitionArray = [];
        if( action.Transitions.Conditions ) {
            transitionArray.push( ...action.Transitions.Conditions );
        }
        if( action.Transitions.Errors ) {
            transitionArray.push( ...action.Transitions.Errors );
        }

        // add different attributes depending on type of transition/link
        transitionArray = transitionArray.map( ( v, i ) => {
                                    if ( v.ErrorType ) {
                                        return { "NextAction": v.NextAction
                                                , "ErrorType": v.ErrorType
                                                , "Type": "Error" };
                                    }
                                    return { "NextAction":  v.NextAction
                                            , "Condition": `${v.Condition.Operator} ${v.Condition.Operands}`
                                            , "Type": "Condition" };
                                } );

        // draw lines for errors if any
        transitionArray.forEach( v => {

            let lineText = ( v.Type === "Error" ? v.ErrorType : v.Condition );// + ( v.NextAction != nextId ? '' : ' (default)' );

            let defaultLineColor = ( v.Type === "Error" ? ERROR_LINE_COLOR : NORMAL_LINE_COLOR );
            let lineColor = ( v.NextAction != nextId ? defaultLineColor : SUCCESS_LINE_COLOR );

            let defaultTextColor = ( v.Type === "Error" ? ERROR_TEXT_COLOR : NORMAL_TEXT_COLOR );
            let textColor = ( v.NextAction != nextId ? defaultTextColor : SUCCESS_TEXT_COLOR );

            let tgtRectangle = actionMap.get( v.NextAction )?.rectangle;

            // increment counter of lines
            srcRectangle.outgoing ++;
            tgtRectangle.incoming ++;

            let coords = getCoordinatesBetweenRects( srcRectangle, tgtRectangle );
            let line = getNewPolyLineWithCoordinates( coords, actionMap );
            line.setAttribute( "stroke", lineColor );

            nextIdLineAlreadyDrawn = ( v.NextAction == nextId );

            // set text to middle point of the line
            let middleX = coords.middleX;
            // if text is overwriting the rectangle, move it to the left
            if( coords.x2 - coords.middleX < 40 
                    && Math.abs( coords.y2 - coords.y1 ) > 10 ) {
                middleX = coords.middleX - 40;
            }
            let middleY = coords.middleY + 13;

            // add text to the error line
            let textElement = getNewText( middleX, middleY );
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
                const textRowY = i * FONT_HEIGHT + middleY + OFFSET_TEXT_TO_LINE_Y;
                let tspan = getNewTspan( middleX, textRowY, currentRow );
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

        // increment counter of lines
        srcRectangle.outgoing ++;
        tgtRectangle.incoming ++;

        let coords = getCoordinatesBetweenRects( srcRectangle, tgtRectangle );

        let line = getNewPolyLineWithCoordinates( coords, actionMap );
        line.setAttribute( "stroke", SUCCESS_LINE_COLOR );

        let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
        g.appendChild( line );
        g.setAttribute( "class", "polyline" );
        flowSvg.appendChild( g );
    }
}

function getCoordinatesBetweenRects( srcRectangle, tgtRectangle ) {
    if( ! tgtRectangle ) {
        tgtRectangle = srcRectangle;
    }
    // determine coordinates of link
    let x1, y1, x2, y2, sourceDirection, targetDirection, middleX, middleY;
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
            
            middleX = parseInt( ( x2 + x1 ) / 2 );
            middleY = y2;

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
            
            middleX = parseInt( ( x2 + x1 ) / 2 );
            middleY = parseInt( ( y2 + y1 ) / 2 );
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

            middleX = parseInt( ( x2 + x1 ) / 2 );
            middleY = parseInt( ( y2 + y1 ) / 2 );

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
            
            middleX = parseInt( ( x2 + x1 ) / 2 );
            middleY = parseInt( ( y2 + y1 ) / 2 );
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
        middleX += horizontalAdjustment;
    }
    if( sourceDirection == RIGHT ) {
        const VERTICAL_ADJUSTMENT = 8 * srcRectangle.outgoingRight;
        srcRectangle.outgoingRight ++;
        y1 += VERTICAL_ADJUSTMENT;
        middleY += VERTICAL_ADJUSTMENT;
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
        middleX += horizontalAdjustment;
    }
    if( targetDirection == LEFT ) {
        const VERTICAL_ADJUSTMENT = 8 * tgtRectangle.incomingLeft;
        tgtRectangle.incomingLeft ++;
        y2 += VERTICAL_ADJUSTMENT;
        middleY += VERTICAL_ADJUSTMENT;
    }

    // from top to bottom/right to left adjust position of text to not overlap
    if( sourceDirection == BOTTOM && targetDirection == TOP ) {
        middleY += 10 * srcRectangle.outgoingBottom + 15;
    }
    if( sourceDirection == TOP && targetDirection == BOTTOM ) {
        middleY += 10 * tgtRectangle.incomingBottom + 15;
    }

    middleY -= 9;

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
    return { x1, y1, x2, y2, middleX, middleY, xDistanceInLetters, sourceDirection, targetDirection };
}

function getNewPolyLineWithCoordinates( coords, actionMap ) {
    let { x1, y1, x2, y2, middleX, middleY, sourceDirection, targetDirection } = coords;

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
            pathArray.push( { x: x1, y: middleY } );
            pathArray.push( { x: x2, y: middleY } );

            // if line is bending inside a rect then go around it
            for( const [ key, action ] of actionMap ) {
                let rect = action.rectangle;
                // check whether line is inside or crosses a rect
                let x1InRect = x1 > rect.x && x1 < rect.x2;
                let x2InRect = x2 > rect.x && x2 < rect.x2;
                if( ( x1InRect || x2InRect )
                        && ( ( middleY >= rect.y && middleY <= rect.y2 ) 
                            || ( y1 < rect.y && middleY > rect.y2 ) || ( middleY < rect.y && y1 > rect.y2 ) )
                        ) {
                    
                    if( x1InRect ) {
                        // remove points
                        pathArray.splice( 1, 2 );
                        // add lines around rect
                        pathArray.push( { x: x1, y: rect.y - distanceFromRect } );
                        pathArray.push( { x: rect.x2 + distanceFromRect, y: rect.y - distanceFromRect } );
                        pathArray.push( { x: rect.x2 + distanceFromRect, y: middleY } );
                        pathArray.push( { x: x2, y: middleY } );
                        break;
                    }
                    
                    if( x2InRect ) {
                        // remove point
                        pathArray.splice( 2, 1 );
                        let direction = Math.sign( x2 - x1 ); // -1 if right->left, 1 otherwise
                        // add lines around rect
                        pathArray.push( { x: rect.x2 - direction * distanceFromRect, y: middleY } );
                        if( direction < 0 ) {
                            // right to left:  move to above the rect
                            pathArray.push( { x: rect.x2 - direction * distanceFromRect, y: rect.y - distanceFromRect } );
                            pathArray.push( { x: x2, y: rect.y - distanceFromRect } );
                        } else {
                            pathArray.push( { x: rect.x2 - direction * distanceFromRect, y: rect.y2 + distanceFromRect } );
                            pathArray.push( { x: x2, y: rect.y2 + distanceFromRect } );
                        }
                        break;
                    }
    
                }
            }

        } else {
            // if start and end are in the same X, leave it a straight vertical line

            // if line is crossing a rect then go around it
            for( const [ key, action ] of actionMap ) {
                let rect = action.rectangle;
                // check whether line crosses a rect
                if( x1 > rect.x && x1 < rect.x2 
                        && ( ( y1 < rect.y && y2 > rect.y2 ) || ( y2 < rect.y && y1 > rect.y2 ) ) 
                        ) {
                    // add lines around rect
                    pathArray.push( { x: x1, y: rect.y - distanceFromRect } );
                    pathArray.push( { x: rect.x - distanceFromRect, y: rect.y - distanceFromRect } );
                    pathArray.push( { x: rect.x - distanceFromRect, y: rect.y + distanceFromRect } );
                    pathArray.push( { x: x1, y: rect.y + distanceFromRect } );
                    break;
                }
            }
        }
    }

    if( sourceDirection == BOTTOM && targetDirection == LEFT ) {
        // L shaped line with text in center
        pathArray.push( { x: x1, y: y2 } );

        // if line is bending inside a rect then go around it
        for( const [ key, action ] of actionMap ) {
            let rect = action.rectangle;
            // check whether line crosses a rect
            if( x1 > rect.x && x1 < rect.x2 
                    && ( ( y2 >= rect.y && y2 <= rect.y2 ) || ( y1 < rect.y && y2 > rect.y2 ) || ( y2 < rect.y && y1 > rect.y2 ) )
                    ) {
                // remove point inside the rect
                pathArray.splice( 1, 1 );
                // add lines around rect
                pathArray.push( { x: x1, y: rect.y - distanceFromRect } );
                pathArray.push( { x: rect.x2 + distanceFromRect, y: rect.y - distanceFromRect } );
                pathArray.push( { x: rect.x2 + distanceFromRect, y: y2 } );
                break;
            }
        }
    }

    if( sourceDirection == RIGHT && targetDirection == LEFT ) {
        pathArray.push( { x: middleX, y: y1 } );
        pathArray.push( { x: middleX, y: y2 } );

        // if line is bending inside a rect then go around it
        for( const [ key, action ] of actionMap ) {
            let rect = action.rectangle;
        }
    }

    // finish at the target rect
    pathArray.push( { x: x2, y: y2 } );

    // // check each line against list of rects and change paths around them
    // const distanceFromRect = 10;
    // for( const [ key, action ] of actionMap ) {
    //     let rect = action.rectangle;
    //     // check each segment of the line
    //     let segmentStart = pathArray[ 0 ];
    //     let pathArrayLength = pathArray.length;
    //     for( let i = 0; i < pathArrayLength; i++ ) {
    //         let segmentEnd = pathArray[ i ];
    //         // let nextSegment = ( i < pathArrayLength - 1 ? pathArray[ i + 1 ] : null );
    //         // check whether segment ends inside a rect
    //         if( segmentEnd.x > rect.x && segmentEnd.x < rect.x2 
    //                 && segmentEnd.y > rect.y && segmentEnd.y < rect.y2 ) {
    //             // move segment end away from the rect depending on segment start
    //             if( segmentEnd.x == segmentStart.x ) {
    //                 let originalY = segmentEnd.y;
    //                 // line is vertical, make it end prior to the rect
    //                 if( segmentStart.y < rect.y ) {
    //                     // line started above rect, make it end above rect
    //                     segmentEnd.y = rect.y - distanceFromRect;
    //                 } else {
    //                     // line started below rect, make it end below rect
    //                     segmentEnd.y = rect.y2 + distanceFromRect;
    //                 }
    //                 // add other segments around the rect
    //                 pathArray.splice( i + 1, 0, { x: rect.x2 + distanceFromRect, y: segmentEnd.y } );
    //                 pathArray.splice( i + 2, 0, { x: rect.x2 + distanceFromRect, y: originalY } );
    //                 pathArray.splice( i + 3, 0, { x: rect.x2 + distanceFromRect, y: rect.y2 + distanceFromRect } );
    //                 pathArray.splice( i + 4, 0, { x: segmentEnd.x, y: rect.y2 + distanceFromRect } );
    //                 pathArray.splice( i + 5, 1 );
    //             }
    //             if( segmentEnd.y == segmentStart.y ) {
    //                 let originalX = segmentEnd.x;
    //                 // line is horizontal, make it end prior to the rect
    //                 if( segmentStart.x < rect.x ) {
    //                     // line started left of rect, make it end left of rect
    //                     segmentEnd.x = rect.x - distanceFromRect;
    //                 } else {
    //                     // line started right of rect, make it end right of rect
    //                     segmentEnd.x = rect.x2 + distanceFromRect;
    //                 }
    //                 // add other segments past the rect to keep line around the rect
    //                 pathArray.splice( i + 1, 0, { x: segmentEnd.x, y: rect.y - distanceFromRect } );
    //                 pathArray.splice( i + 2, 0, { x: originalX, y: rect.y - distanceFromRect } );
    //                 pathArray.splice( i + 3, 0, { x: rect.x2 + distanceFromRect, y: rect.y - distanceFromRect } );
    //                 pathArray.splice( i + 4, 0, { x: rect.x2 + distanceFromRect, y: segmentEnd.y } );
    //                 pathArray.splice( i + 5, 1 );
    //             }

    //             console.log( pathArray );
    //             flagLine = true;
    //         }

    //         // check whether segment crosses a rect vertically (x inside rect column, y starts before, ends after rect)
    //         if( segmentEnd.x > rect.x && segmentEnd.x < rect.x2 
    //                 && segmentStart.y < rect.y2 && segmentEnd.y > rect.y ) {
    //             // TODO:  change segment end away from the rect depending on segment start

    //         }

    //         segmentStart = segmentEnd;
    //     }
    // }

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
        if( action.Parameters[ attribute ] == action.Parameters.Text ) {
            description += `${attribute}: ${action.Parameters[ attribute ]}`;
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
        description = description + ` | ${attribute}: ${innerAttribute}: ${innerValue}`;
    }
    return description;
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