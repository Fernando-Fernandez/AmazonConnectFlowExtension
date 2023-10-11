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
    const flowName = flowDefinition.name ?? flowDefinition.ContactFlowModuleName;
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
        + " .polyline polyline { stroke-width: 3px; fill: none; }"
        + " .polyline:hover polyline { stroke-width: 5px; }"
        + " .polyline:hover tspan { font-weight: bold; }";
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

        // store coordinates
        action.rectangle = {
            "x": x,
            "y": y,
            "width": MAX_RECT_WIDTH,
            "height": rectHeight + HEADER_HEIGHT, 
            "x2": x + MAX_RECT_WIDTH, 
            "y2": y + rectHeight + HEADER_HEIGHT
        };

        // update the SVG height to fit all elements so far
        maxY = Math.max( descriptionRectY + rectHeight + 10, maxY );

        // group the header + text with the rectangles
        let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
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

    // draw links between elements
    for( const [ key, action ] of actionMap ) {
        let id = action.Identifier;
        let nextId = action.Transitions.NextAction;
        let nextIdLineAlreadyDrawn = false;

        // get coordinates from source element
        let srcRectangle = action.rectangle;

        // store line coordinates to avoid collisions
        let lineMap = new Map();

        // draw lines for errors if any
        action.Transitions.Errors?.map( ( v, i ) => {
                                    return { "NextAction":  v.NextAction, "ErrorType": v.ErrorType };
                                } )
                                .forEach( v => {
                                    let tgtRectangle = actionMap.get( v.NextAction )?.rectangle;

                                    let coords = getCoordinatesBetweenRects( srcRectangle, tgtRectangle );

                                    // keep count of lines already drawn between same coordinates
                                    // so that text can be offset and not overlap
                                    let coordKey = getCoordinatesKey( coords );
                                    let countCoords = ( lineMap.get( coordKey ) ?? 0 ) + 1;
                                    let coordsOffset = countCoords * OFFSET_FACTOR_PER_REPEATED_LINE;
                                    lineMap.set( coordKey, countCoords );

        // TODO:  instead of countCoords, use countSource/countTarget to avoid lines going/coming to same spots
                                    let line = getNewPolyLineWithCoordinates( coords, countCoords, actionMap );
                                    // let line = getNewLineWithCoordinates( coords );
                                    let lineColor = ( v.NextAction != nextId ? ERROR_LINE_COLOR : SUCCESS_LINE_COLOR );
                                    line.setAttribute( "stroke", lineColor );

                                    nextIdLineAlreadyDrawn = ( v.NextAction == nextId );

                                    // set text to middle point of the line
                                    let middleX = coords.middleX + coordsOffset;
                                    let middleY = coords.middleY + coordsOffset;

                                    // add text to the error line
                                    let errorText = getNewText( middleX, middleY );
                                    // errorText.textContent = v.ErrorType;
                                    errorText.setAttribute( "class", "smallText" );
                                    let textColor = ( v.NextAction != nextId ? ERROR_TEXT_COLOR : SUCCESS_TEXT_COLOR );
                                    errorText.setAttribute( "stroke", textColor );
                                    errorText.setAttribute( "fill", textColor );

                                    let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
                                    g.appendChild( line );
                                    g.appendChild( errorText );
                                    g.setAttribute( "class", "polyline" );
                                    flowSvg.appendChild( g );

                                    // word wrap condition text if line is too short
                                    // and there is not enough vertical space
                                    let textLimit = LINE_WORD_WRAP_LIMIT;
                                    if( Math.abs( coords.x2 - coords.x1 ) <= LINE_WORD_WRAP_LIMIT
                                            && Math.abs( coords.y2 - coords.y1 ) <= LINE_WORD_WRAP_LIMIT ) {
                                        textLimit = coords.xDistanceInLetters;
                                    }
                                    let rows = wordWrapTextIntoRows( v.ErrorType, textLimit );

                                    // create tspans for each row
                                    for( let i = 0; i < rows.length; i++ ) {
                                        let currentRow = rows[ i ];
                                        // create tspan
                                        const textRowY = i * FONT_HEIGHT + middleY + OFFSET_TEXT_TO_LINE_Y;
                                        let tspan = getNewTspan( coords.middleX, textRowY, currentRow );
                                        tspan.setAttribute( "fill", textColor );
                                        errorText.appendChild( tspan );
                                    }
                                } );

        // draw lines for conditions if any
        action.Transitions.Conditions?.map( ( v, i ) => {
                                    return { "NextAction":  v.NextAction
                                            , "Condition": `${v.Condition.Operator} ${v.Condition.Operands}` };
                                } )
                                .forEach( v => {
                                    let tgtRectangle = actionMap.get( v.NextAction )?.rectangle;

                                    let coords = getCoordinatesBetweenRects( srcRectangle, tgtRectangle );

                                    // keep count of lines already drawn between same coordinates
                                    // so that text can be offset and not overlap
                                    let coordKey = getCoordinatesKey( coords );
                                    let countCoords = ( lineMap.get( coordKey ) ?? 0 ) + 1;
                                    let coordsOffset = countCoords * OFFSET_FACTOR_PER_REPEATED_LINE;
                                    lineMap.set( coordKey, countCoords );

        // TODO:  instead of countCoords, use countSource/countTarget to avoid lines going/coming to same spots
                                    let line = getNewPolyLineWithCoordinates( coords, countCoords, actionMap );
                                    // let line = getNewLineWithCoordinates( coords );
                                    let lineColor = ( v.NextAction != nextId ? NORMAL_LINE_COLOR : SUCCESS_LINE_COLOR );
                                    line.setAttribute( "stroke", lineColor );

                                    nextIdLineAlreadyDrawn = ( v.NextAction == nextId );

                                    // set text to middle point of the line
                                    let middleX = coords.middleX + coordsOffset;
                                    let middleY = coords.middleY + coordsOffset;

                                    // add text to the condition line
                                    let conditionText = getNewText( middleX, middleY );
                                    conditionText.setAttribute( "class", "smallText" );
                                    let textColor = ( v.NextAction != nextId ? NORMAL_TEXT_COLOR : SUCCESS_TEXT_COLOR );
                                    conditionText.setAttribute( "stroke", textColor );
                                    conditionText.setAttribute( "fill", textColor );

                                    let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
                                    g.appendChild( line );
                                    g.appendChild( conditionText );
                                    g.setAttribute( "class", "polyline" );
                                    flowSvg.appendChild( g );

                                    // word wrap condition text if line is too short 
                                    // and there is not enough vertical space
                                    let textLimit = LINE_WORD_WRAP_LIMIT;
                                    if( Math.abs( coords.x2 - coords.x1 ) <= LINE_WORD_WRAP_LIMIT
                                        && Math.abs( coords.y2 - coords.y1 ) <= LINE_WORD_WRAP_LIMIT ) {
                                        textLimit = coords.xDistanceInLetters;
                                    }
                                    let rows = wordWrapTextIntoRows( v.Condition, textLimit );

                                    // create tspans for each row
                                    for( let i = 0; i < rows.length; i++ ) {
                                        let currentRow = rows[ i ];
                                        // create tspan
                                        const textRowY = i * FONT_HEIGHT + middleY + OFFSET_TEXT_TO_LINE_Y;
                                        let tspan = getNewTspan( coords.middleX, textRowY, currentRow );
                                        conditionText.appendChild( tspan );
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
        let coords = getCoordinatesBetweenRects( srcRectangle, tgtRectangle );
        // let countCoords = ( lineMap.get( coords ) ?? 0 ) + 1;
        // lineMap.set( coords, countCoords );

        let line = getNewPolyLineWithCoordinates( coords, 0, actionMap );
        // let line = getNewLineWithCoordinates( coords );
        line.setAttribute( "stroke", SUCCESS_LINE_COLOR );
        let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
        g.appendChild( line );
        g.setAttribute( "class", "polyline" );
        flowSvg.appendChild( g );
    }
}

function getCoordinatesKey( coords ) {
    // sort it so that lines between the same pair are matched regardless of direction
    if( coords.x1 < coords.x2 ) {
        return coords.x1 + "^" + coords.y1 + "^" + coords.x2 + "^" + coords.y2;
    } else if( coords.x1 > coords.x2 ) {
        return coords.x2 + "^" + coords.y2 + "^" + coords.x1 + "^" + coords.y1;
    } else if( coords.y1 < coords.y2 ) {
        return coords.x1 + "^" + coords.y1 + "^" + coords.x2 + "^" + coords.y2;
    }

    return coords.x2 + "^" + coords.y2 + "^" + coords.x1 + "^" + coords.y1;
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
        if( word == "NoMatchingCondition" || word == "NoMatchingError" ) {
            word = "No match";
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

    description += action.Parameters.Text ?? "";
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

function getCoordinatesBetweenRects( srcRectangle, tgtRectangle ) {
    if( ! tgtRectangle ) {
        tgtRectangle = srcRectangle;
    }
    // determine coordinates of link
    let x1, y1, x2, y2, sourceDirection, targetDirection, middleX, middleY;
    const HALF_WIDTH = ( MAX_RECT_WIDTH / 2 );

    let verticalOffset = tgtRectangle.y - srcRectangle.y2;
    let horizontalOffset = tgtRectangle.x - srcRectangle.x - HALF_WIDTH;
    if( verticalOffset >= 15 ) {
        // src is above tgt, link bottom of src to tgt
        sourceDirection = BOTTOM;
        x1 = srcRectangle.x + HALF_WIDTH;
        y1 = srcRectangle.y2;

        // decide where to link tgt
        if( horizontalOffset >= 15 ) {
            // if tgt is below but to the right of src, link to the left of tgt
            targetDirection = LEFT;
            // point line to the left of tgt
            x2 = tgtRectangle.x;
            y2 = tgtRectangle.y + 5;
            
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
                x2 = tgtRectangle.x + HALF_WIDTH;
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
            x1 = srcRectangle.x + HALF_WIDTH;
            y1 = srcRectangle.y;
            if( x1 >= tgtRectangle.x && x1 <= tgtRectangle.x2 ) {
                // if line is already above tgt, keep line straight
                x2 = x1;
            } else {
                // point line to the middle of tgt
                x2 = tgtRectangle.x + HALF_WIDTH;
            }
            y2 = tgtRectangle.y2;

            middleX = parseInt( ( x2 + x1 ) / 2 );
            middleY = parseInt( ( y2 + y1 ) / 2 );

        } else {
            // src is to the left of tgt, link right of src to left of tgt
            sourceDirection = RIGHT;
            targetDirection = LEFT;
            x1 = srcRectangle.x + srcRectangle.width;
            // start line at a height that matchs both rects
            y1 = Math.min( Math.max( srcRectangle.y + 10, tgtRectangle.y + 5 ), srcRectangle.y2 - 5 );
            // if( srcRectangle.y + 10 >= tgtRectangle.y && srcRectangle.y + 10 <= tgtRectangle.y2 ) {
            //     y1 = srcRectangle.y + 10;
            // } else {
            //     y1 = srcRectangle.y + ( srcRectangle.height / 2 );
            // }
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
    
    // calculate middle point and store it
    let xDistanceInLetters = Math.max( 5, Math.abs( x2 - x1 ) / 7 );
    return { x1, y1, x2, y2, middleX, middleY, xDistanceInLetters, sourceDirection, targetDirection };
}

function getNewPolyLineWithCoordinates( coords, countCoords, actionMap ) {
    let { x1, y1, x2, y2, middleX, middleY, sourceDirection, targetDirection } = coords;

    if( countCoords ) {
        // apply offset to line so it doesn't overlap as much
        middleX = middleX + countCoords * OFFSET_DUPLICATE_LINE_X;
        middleY = middleY + countCoords * OFFSET_DUPLICATE_LINE_Y;
    }

    let path;
    let pathArray = [];

    // determine coordinates of polygon line
    // which primary direction to go

    // TODO:  make a list of line segments, then check each one against the list of rects

    const ADJUSTMENT = 30;

    // TODO:  instead of countCoords, use countSource/countTarget to avoid lines going/coming to same spots
    if( countCoords ) {
        // apply horizontal offset to line so it doesn't overlap as much
        if( sourceDirection == TOP || sourceDirection == BOTTOM ) {
            x1 = x1 + countCoords * OFFSET_DUPLICATE_LINE_X;
        }
        if( targetDirection == TOP || targetDirection == BOTTOM ) {
            x2 = x2 + countCoords * OFFSET_DUPLICATE_LINE_X;
        }
        
        // apply vertical offset to line so it doesn't overlap as much
        if( sourceDirection == RIGHT ) {
            y1 = y1 + countCoords * OFFSET_DUPLICATE_LINE_Y;
        }
        if( targetDirection == LEFT ) {
            y2 = y2 + countCoords * OFFSET_DUPLICATE_LINE_Y;
        }
    }

    if( ( sourceDirection == TOP && targetDirection == BOTTOM ) 
            || ( sourceDirection == BOTTOM && targetDirection == TOP ) ) {

        // const OFFSET_STUB = 15;
        // const ADJUSTMENT = 30;
        // pathArray = [ { x1: x1, y1: y1 + OFFSET_STUB }
        //             , { x1: x1, y1: middleY          }
        //             , { x1: x2, y1: middleY          }
        //             , { x1: x2, y1: y2 - OFFSET_STUB } ];
        // // check each segment against list of rects and change paths around them
        // for( const [ key, action ] of actionMap ) {
        //     let rectX1 = action.rectangle.x;
        //     let rectX2 = action.rectangle.x + action.rectangle.width;
        //     let rectY1 = action.rectangle.y;
        //     let rectY2 = action.rectangle.y2;
        //     for( let i = 0; i < pathArray.length - 1; i++ ) {
        //         let segmentStart = pathArray[ i ];
        //         let segmentEnd = pathArray[ i + 1 ];

        //         // check if segment is vertical
        //         if( segmentStart.x1 == segmentEnd.x1 ) {
        //             // skip if segment is already outside rect horizontally
        //             if( segmentStart.x1 < rectX1 || segmentStart.x1 > rectX2 ) {
        //                 continue;
        //             }

        //             // segment is within rect horizontally
        //             // check if segment intersects with rect vertically
        //             let segmentCrossesRectVertically = ( segmentStart.y1 <= rectY1 && segmentEnd.y1 >= rectY2 );
        //             let segmentStartsWithinRect = ( segmentStart.y1 >= rectY1 && segmentStart.y1 <= rectY2 );
        //             let segmentEndsWithinRect = ( segmentEnd.y1 >= rectY1 && segmentEnd.y1 <= rectY2 );
        //             if( segmentCrossesRectVertically || segmentStartsWithinRect || segmentEndsWithinRect ) {
        //                 // move segments horizontally 50 pixels after rect
        //                 segmentStart.x1 += ADJUSTMENT;
        //                 segmentEnd.x1 += ADJUSTMENT;
        //                 segmentEnd.x1 += ADJUSTMENT;
        //             }

        //         } else {
        //             // segment is horizontal
        //             // skip if segment is already outside rect vertically
        //             if( segmentStart.y1 < rectY1 || segmentStart.y1 > rectY2 ) {
        //                 continue;
        //             }

        //             // segment is within rect vertically
        //             // check if segment intersects with rect horizontally
        //             let segmentCrossesRectHorizontally = ( segmentStart.x1 <= rectX1 && segmentEnd.x1 >= rectX2 );
        //             let segmentStartsWithinRect = ( segmentStart.x1 >= rectX1 && segmentStart.x1 <= rectX2 );
        //             let segmentEndsWithinRect = ( segmentEnd.x1 >= rectX1 && segmentEnd.x1 <= rectX2 );
        //             if( segmentCrossesRectHorizontally || segmentStartsWithinRect || segmentEndsWithinRect ) {
        //                 // move segments vertically 50 pixels before rect
        //                 segmentStart.y1 -= ADJUSTMENT;
        //                 segmentEnd.y1 -= ADJUSTMENT;
        //                 segmentEnd.y1 -= ADJUSTMENT;
        //             }
        //         }
        //     }
        // }

        // path = pathArray.reduce( ( thePath, segment ) => {
        //     return thePath + `${segment.x1},${segment.y1} `
        // }, '' );
        // path = `${x1},${y1} ${path}${x2},${y2}`;

        path = `${x1},${y1} ${x1},${middleY} ${x2},${middleY} ${x2},${y2}`;

        // TODO:  check each segment against list of rects and change paths around them
        for( const [ key, action ] of actionMap ) {
            // if the middle point is inside any rect, "move" it to above the rect
            if( middleX > action.rectangle.x && middleX < action.rectangle.x2
                    && y1 > action.rectangle.y && y1 < action.rectangle.y2 ) {
                let middleY = action.rectangle.y - 50;
                path = `${x1},${y1} ${x1},${middleY} ${x2},${middleY} ${x2},${y2}`;
                coords.middleY = middleY;
                break;
            }
        }
    }

    if( sourceDirection == BOTTOM && targetDirection == LEFT ) {
        path = `${x1},${y1} ${x1},${y2} ${x2},${y2}`;

        // // check each segment against list of rects and change paths around them
        // for( const [ key, action ] of actionMap ) {
        //     // if the middle point is inside any rect, "move" it to above the rect
        //     if( middleX > action.rectangle.x && middleX < action.rectangle.x2
        //             && y1 > action.rectangle.y && y1 < action.rectangle.y2 ) {
        //         let middleY = action.rectangle.y - 50;
        //         path = `${x1},${y1 - 10} ${x1 + 15},${y1 - 10} ${x1 + 15},${middleY} ${x2 - 15},${middleY} ${x2 - 15},${y2 - 10} ${x2},${y2 - 10}`;
        //         coords.middleY = middleY;
        //         break;
        //     }
        // }
    }

    if( sourceDirection == RIGHT && targetDirection == LEFT ) {
        path = `${x1},${y1} ${middleX},${y1} ${middleX},${y2} ${x2},${y2}`;

        // check each segment against list of rects and change paths around them
        for( const [ key, action ] of actionMap ) {
            // if the middle point is inside any rect, "move" it to above the rect
            if( middleX > action.rectangle.x && middleX < action.rectangle.x2
                    && y1 > action.rectangle.y && y1 < action.rectangle.y2 ) {
                let middleY = action.rectangle.y - 50;
                path = `${x1},${y1 - 10} ${x1 + 15},${y1 - 10} ${x1 + 15},${middleY} ${x2 - 15},${middleY} ${x2 - 15},${y2 - 10} ${x2},${y2 - 10}`;
                coords.middleY = middleY;
                break;
            }
        }
    }

    let polyline = document.createElementNS( SVG_NAMESPACE_URI, "polyline" );
    polyline.setAttribute( "points", path );
    polyline.setAttribute( "marker-end", "url(#arrow)" );
    return polyline;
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