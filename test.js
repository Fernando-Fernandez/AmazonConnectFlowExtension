// set default dimensions
const SPACING = 1.20;
const MAX_WIDTH = 220;
const FONT_SIZE_HORIZONTAL = 6;
const HEADER_FONT_SIZE_HORIZONTAL = 9;
const WORD_WRAP_LIMIT = Number( MAX_WIDTH / FONT_SIZE_HORIZONTAL ) - 1;
const FONT_SIZE_VERTICAL = 17;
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

document.getElementById( "zoomIn" ).addEventListener( 'click', function() { zoomIn(); } );
document.getElementById( "zoomOut" ).addEventListener( 'click', function() { zoomOut(); } );
document.getElementById( "printSvg" ).addEventListener( 'click', function() { printSvg(); } );
document.getElementById( "save" ).addEventListener( 'click', function() { save(); } );

// fetch( './sampleFlow2.json' )
//     .then( response => response.json() )
//     .then( flowDefinition => setFlow( flowDefinition ) );
var openFile = function(event) {
    var input = event.target;
  
    var reader = new FileReader();
    reader.onload = function() {
        var text = reader.result;
        setFlow( JSON.parse( text ) );
    };
    reader.readAsText(input.files[0]);
};

// let flowDefinition = getFlowDefinition();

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
    flowSvg.setAttribute( "id", "theSvg" );
    flowSvg.setAttribute( "name", flowDefinition.name );
    flowSvg.setAttribute( "stroke", "darkGray" );
    flowSvg.setAttribute( "style", "overflow: scroll; width: 100%;" );

    // add CSS
    const svgCSS = document.createElementNS( SVG_NAMESPACE_URI, "style" );
    svgCSS.textContent = ".text { font: bold 16px sans-serif; stroke: dimgray; dominant-baseline: middle; text-anchor: left; }"
        + ".smallText { font-size: 12px; font-family: sans-serif; text-anchor: middle;  }"
        + " .tspan { font: normal 12px sans-serif; fill: black; }"
        + " .rect { fill: whiteSmoke; }"
        + " .headerRect { fill: lightGray; }"
        + " .title { font: bold 20px sans-serif; }";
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
        let x = action.position.x * SPACING;
        let y = action.position.y * SPACING;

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
        let headerTextLength = Math.min( type.length * HEADER_FONT_SIZE_HORIZONTAL, MAX_WIDTH - 20 );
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
                const textRowY = i * FONT_SIZE_VERTICAL + descriptionRectY + 15;
                let tspan = getNewTspan( x + 10, textRowY, currentRow );
                text.appendChild( tspan );
            }
        }

        // set rect height to fit the word wrapped text
        let rectHeight = Math.max( textRows * FONT_SIZE_VERTICAL + 7, 20 );
        rect.setAttribute( "height", rectHeight );

        // store coordinates
        action.rectangle = {
            "x": x,
            "y": y,
            "width": MAX_WIDTH,
            "height": rectHeight + HEADER_HEIGHT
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
    flowSvg.setAttribute( "viewBox", `${minX - 10} ${minY - 10} ${maxX + MAX_WIDTH - minX + 20} ${maxY - minY + 20}` );

    // create centered title
    let middleTitleX = ( maxX + MAX_WIDTH - minX - flowDefinition.name.length * 6 * HEADER_FONT_SIZE_HORIZONTAL ) / 2;
    let title = getNewText( middleTitleX, 10 );
    title.textContent = flowDefinition.name;
    title.setAttribute( "class", "title" );
    flowSvg.appendChild( title );

    // draw links between elements
    for( const [ key, action ] of actionMap ) {
        let id = action.Identifier;
        let nextId = action.Transitions.NextAction;
        let nextIdLineDrawn = false;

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

                                    let coords = getNewLineBetweenRects( srcRectangle, tgtRectangle );

                                    // keep count of lines already drawn between same coordinates
                                    // so that text can be offset and not overlap
                                    let coordKey = coords.x1 + "^" + coords.y1 + "^" + coords.x2 + "^" + coords.y2;
                                    let countCoords = ( lineMap.get( coordKey ) ?? 0 ) + 1;
                                    let coordsOffset = countCoords * 12;
                                    lineMap.set( coordKey, countCoords );

                                    let line = getNewLineWithCoordinates( coords );
                                    let lineColor = ( v.NextAction != nextId ? ERROR_LINE_COLOR : SUCCESS_LINE_COLOR );
                                    line.setAttribute( "stroke", lineColor );

                                    nextIdLineDrawn = ( v.NextAction == nextId );

                                    // set text to middle point of the line
                                    let middleX = coords.middleX + coordsOffset;
                                    let middleY = coords.middleY + coordsOffset;

                                    // add text to the error line
                                    let errorText = getNewText( middleX, middleY );
                                    // errorText.textContent = v.ErrorType;
                                    errorText.setAttribute( "class", "smallText" );
                                    let textColor = ( v.NextAction != nextId ? ERROR_TEXT_COLOR : SUCCESS_TEXT_COLOR );
                                    errorText.setAttribute( "stroke", textColor );

                                    let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
                                    g.appendChild( line );
                                    g.appendChild( errorText );
                                    flowSvg.appendChild( g );

                                    // word wrap line error text
                                    let textLimit = 100;
                                    if( Math.abs( coords.y2 - coords.y1 ) < 100 ) {
                                        textLimit = coords.xDistanceInLetters;
                                    }
                                    let rows = wordWrapTextIntoRows( v.ErrorType, textLimit );

                                    // create tspans for each row
                                    for( let i = 0; i < rows.length; i++ ) {
                                        let currentRow = rows[ i ];
                                        // create tspan
                                        const textRowY = i * FONT_SIZE_VERTICAL + middleY + 15;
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

                                    let coords = getNewLineBetweenRects( srcRectangle, tgtRectangle );

                                    // keep count of lines already drawn between same coordinates
                                    // so that text can be offset and not overlap
                                    let coordKey = coords.x1 + "^" + coords.y1 + "^" + coords.x2 + "^" + coords.y2;
                                    let countCoords = ( lineMap.get( coordKey ) ?? 0 ) + 1;
                                    let coordsOffset = countCoords * 12;
                                    lineMap.set( coordKey, countCoords );

                                    let line = getNewLineWithCoordinates( coords );
                                    let lineColor = ( v.NextAction != nextId ? NORMAL_LINE_COLOR : SUCCESS_LINE_COLOR );
                                    line.setAttribute( "stroke", lineColor );

                                    nextIdLineDrawn = ( v.NextAction == nextId );

                                    // set text to middle point of the line
                                    let middleX = coords.middleX + coordsOffset;
                                    let middleY = coords.middleY + coordsOffset;

                                    // add text to the condition line
                                    let conditionText = getNewText( middleX, middleY );
                                    conditionText.setAttribute( "class", "smallText" );
                                    let textColor = ( v.NextAction != nextId ? NORMAL_TEXT_COLOR : SUCCESS_TEXT_COLOR );
                                    conditionText.setAttribute( "stroke", textColor );

                                    let g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
                                    g.appendChild( line );
                                    g.appendChild( conditionText );
                                    flowSvg.appendChild( g );

                                    // word wrap line condition text
                                    let textLimit = 100;
                                    if( Math.abs( coords.y2 - coords.y1 ) < 100 ) {
                                        textLimit = coords.xDistanceInLetters;
                                    }
                                    let rows = wordWrapTextIntoRows( v.Condition, textLimit );

                                    // create tspans for each row
                                    for( let i = 0; i < rows.length; i++ ) {
                                        let currentRow = rows[ i ];
                                        // create tspan
                                        const textRowY = i * FONT_SIZE_VERTICAL + middleY + 15;
                                        let tspan = getNewTspan( coords.middleX, textRowY, currentRow );
                                        conditionText.appendChild( tspan );
                                    }
                                } );

        if( ! nextId ) {
            continue;
        }

        if( nextIdLineDrawn ) {
            continue;
        }

        // draw line for default path
        let tgtRectangle = actionMap.get( nextId )?.rectangle;
        let coords = getNewLineBetweenRects( srcRectangle, tgtRectangle );
        // let countCoords = ( lineMap.get( coords ) ?? 0 ) + 1;
        // lineMap.set( coords, countCoords );

        let line = getNewLineWithCoordinates( coords );
        line.setAttribute( "stroke", SUCCESS_LINE_COLOR );
        flowSvg.appendChild( line );
    }
}

function wordWrapTextIntoRows( text, wordWrapLimit ) {
    let wordArray = text.split( " " );

    // check if any of the words are too long and need to be split anyway
    let wordIndex = 0;
    while( wordIndex < wordArray.length ) {
        let word = wordArray[ wordIndex ];
        if( word == "Equals" ) { 
            word = "=";
            wordArray[ wordIndex ] = "=";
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


function wordWrapTextIntoRows2( text, wordWrapLimit ) {
    // word wrapping
    let wordWrapArray = [];
    let wordArray = text.split( " " );
    let currentRow = wordArray[ 0 ];
    let currentWord = wordArray[ 0 ];

    // check if current word is too long and needs to be wrapped
    if( currentWord?.length >= wordWrapLimit ) {
        currentWord = currentRow.substring( wordWrapLimit );
        currentRow = currentRow.substring( 0, wordWrapLimit ).trim();
        wordWrapArray.push( currentRow );
        currentRow = currentWord;
    } else {
        currentWord = wordArray[ 1 ];
    }

    let wordIndex = 1;
    while( wordIndex <= wordArray.length ) {
        if( ! currentWord ) {
            break;
        }
        // check if text has a line break encoded
        if( currentWord?.includes( "|" ) ) {
            if( currentRow != "" ) {
                wordWrapArray.push( currentRow.trim() );
            }
            wordIndex ++;
            currentWord = wordArray[ wordIndex ];
            currentRow = "";
            continue;
        }

        let row = currentRow.trim() + " " + currentWord;

        // check if current word is too long and needs to be wrapped
        if( currentWord?.length >= wordWrapLimit ) {
            currentWord = row.substring( wordWrapLimit );
            currentRow = row.substring( 0, wordWrapLimit ).trim();
            wordWrapArray.push( currentRow );
            currentRow = "";
            continue;
        }

        // check if current row needs to be wrapped
        if( row.length < wordWrapLimit ) {
            currentRow = row;
            wordIndex ++;
            currentWord = wordArray[ wordIndex ];
            continue;
        }

        // current row is complete, get the next word
        wordWrapArray.push( currentRow.trim() );

        currentRow = currentWord;
        wordIndex ++;
        currentWord = wordArray[ wordIndex ];
    }

    if( currentRow != "" ) {
        wordWrapArray.push( currentRow );
    }

    return wordWrapArray;
}

function getFullDescription( action ) {
    let description = action.Parameters.Text;
    for( let attribute in action.Parameters ) {
        // add each attribute and value
        if( action.Parameters[ attribute ] == action.Parameters.Text ) {
            description = `${attribute}: ${action.Parameters[ attribute ]}`;
        } else {
            // check if value is another object
            let value = action.Parameters[ attribute ];
            if( typeof value === 'object' ) {
                if( Array.isArray( value ) ) {
                    value.forEach( innerValue => {
                        for( let innerAttribute in innerValue ) {
                            description = ( description ?? '' ) + ` | ${attribute}: ${innerAttribute}: ${innerValue[ innerAttribute ] }`;
                        }
                    } );
                } else {
                    for( let innerAttribute in value ) {
                        description = ( description ?? '' ) + ` | ${attribute}: ${innerAttribute}: ${value[ innerAttribute ] }`;
                    }
                }
            } else {
                description = ( description ?? '' ) + ` | ${attribute}: ${value}`;
            }
        }
    }
    return description;
}

function getNewRect( x, y ) {
    let rect = document.createElementNS( SVG_NAMESPACE_URI, "rect" );
    rect.setAttribute( "x", x );
    rect.setAttribute( "y", y );
    rect.setAttribute( "class", "rect" );
    rect.setAttribute( "width", MAX_WIDTH );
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

function getNewLineBetweenRects( srcRectangle, tgtRectangle ) {
    if( ! tgtRectangle ) {
        tgtRectangle = srcRectangle;
    }
    // determine coordinates of link
    let x1, y1, x2, y2;
    const HALF_WIDTH = ( MAX_WIDTH / 2 );
    let halfSrcHeight = ( srcRectangle.height / 2 );
    let halfTgtHeight = ( tgtRectangle.height / 2 );

    let verticalOffset = tgtRectangle.y - srcRectangle.y - srcRectangle.height;
    if( verticalOffset > 15 ) {
        // src is above tgt, link bottom of src to top of tgt
        x1 = srcRectangle.x + HALF_WIDTH;
        y1 = srcRectangle.y + srcRectangle.height;
        x2 = tgtRectangle.x + HALF_WIDTH;
        y2 = tgtRectangle.y;
    } else {
        // src is below tgt
        // check if src is to the right of tgt
        if( tgtRectangle.x - srcRectangle.x - MAX_WIDTH < 0 ) {
            // link top of src to bottom of tgt
            x1 = srcRectangle.x + HALF_WIDTH;
            y1 = srcRectangle.y;
            x2 = tgtRectangle.x + HALF_WIDTH;
            y2 = tgtRectangle.y + tgtRectangle.height;
        } else {
            // src is to the left of tgt, link right of src to left of tgt
            x1 = srcRectangle.x + srcRectangle.width;
            y1 = srcRectangle.y + halfSrcHeight;
            x2 = tgtRectangle.x;
            y2 = tgtRectangle.y + halfTgtHeight;
        }
    }
    
    // calculate middle point and store it
    let middleX = parseInt( x1 + ( x2 - x1 ) / 2 );
    let middleY = parseInt( y1 + ( y2 - y1 ) / 2 );
    let xDistanceInLetters = Math.max( 5, Math.abs( x2 - x1 ) / 7 );
    return { x1, y1, x2, y2, middleX, middleY, xDistanceInLetters };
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

function load() {
    console.log( 'load' );
}

function zoomIn() {
    console.log( 'zoomIn' );
    let flowSvg = document.querySelector( "#theSvg" );
    let flowStyle = flowSvg.getAttribute( "style" );
    //overflow: scroll; width: 200%;
    let width = flowStyle.match( /overflow: scroll; width: ([\d\.]+)%/ )[ 1 ];
    width = parseFloat( width );
    flowSvg.setAttribute( "style", `overflow: scroll; width: ${width * 1.25}%` );
}

function zoomOut() {
    console.log( 'zoomOut' );
    let flowSvg = document.querySelector( "#theSvg" );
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

function getFlowDefinition2() {
    return {
        "arn": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/contact-flow/1767e091-750f-43a7-a08d-06d54f35b73f",
        "contactFlowContent": {
            "Version": "2019-10-30",
            "StartAction": "1b40bdee-1cc2-40ea-ad74-01e00b12e108",
            "Metadata": {
                "entryPointPosition": {
                    "x": 69,
                    "y": 97
                },
                "snapToGrid": false,
                "name": "Sample interruptible queue flow with callback",
                "description": "Plays looping audio and offers a callback to the customer every thirty seconds",
                "type": "customerQueue",
                "status": "published",
                "hash": "974df37965cb166472d92921cfc88c669ff636a1662f357dd3b4be3dc43c7201",
                "ActionMetadata": {
                    "1b40bdee-1cc2-40ea-ad74-01e00b12e108": {
                        "position": {
                            "x": 219,
                            "y": 121
                        },
                        "audio": [
                            {
                                "id": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/prompt/0c964ca0-7811-491c-8b4b-ee755beba594",
                                "text": "CustomerQueue.wav",
                                "type": "Prompt"
                            }
                        ],
                        "timeoutUnit": {
                            "display": "Seconds",
                            "value": "sec"
                        }
                    },
                    "f6ea029e-aaee-418f-b65d-faf2a5594000": {
                        "position": {
                            "x": 786,
                            "y": 519
                        }
                    },
                    "bb25d7fc-cd15-44b6-8427-0e6e0d0358dc": {
                        "position": {
                            "x": 956,
                            "y": 33
                        }
                    },
                    "96f7b261-2bf0-407e-bd5b-346e244eb9a1": {
                        "position": {
                            "x": 462,
                            "y": 67
                        },
                        "conditionMetadata": [
                            {
                                "id": "2c9f8f96-8843-4358-87ff-ae272657a1c6",
                                "value": "1"
                            },
                            {
                                "id": "a293ca75-b151-4538-9b9b-4ee39ea18c2f",
                                "value": "2"
                            }
                        ],
                        "useDynamic": false
                    },
                    "ba9f1975-964d-4113-aa61-329f5227fe21": {
                        "position": {
                            "x": 1047,
                            "y": 324
                        },
                        "useDynamic": false
                    },
                    "2ff07095-d5f5-48e8-9162-908eb7f1fb27": {
                        "position": {
                            "x": 712,
                            "y": 42
                        },
                        "useDynamic": false,
                        "useDynamicForEncryptionKeys": true,
                        "countryCodePrefix": "+1"
                    },
                    "5551df8f-cd35-4160-8ab4-b5d8b4a396c2": {
                        "position": {
                            "x": 1650,
                            "y": 130
                        }
                    },
                    "5a0bb403-5cae-4867-bb3d-f119b9a6c81a": {
                        "position": {
                            "x": 1316,
                            "y": 311
                        },
                        "useDynamic": false
                    },
                    "ff2c225e-0f66-4a87-bbd6-61746818db49": {
                        "position": {
                            "x": 1183,
                            "y": 55
                        },
                        "useDynamic": false
                    },
                    "d82a6199-9105-4783-bc41-0bb9792b0c99": {
                        "position": {
                            "x": 1402,
                            "y": 27
                        },
                        "useDynamic": false
                    }
                }
            },
            "Actions": [
                {
                    "Identifier": "1b40bdee-1cc2-40ea-ad74-01e00b12e108",
                    "Parameters": {
                        "InterruptFrequencySeconds": "30",
                        "Messages": [
                            {
                                "PromptId": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/prompt/0c964ca0-7811-491c-8b4b-ee755beba594"
                            }
                        ]
                    },
                    "Transitions": {
                        "Errors": [],
                        "Conditions": [
                            {
                                "NextAction": "96f7b261-2bf0-407e-bd5b-346e244eb9a1",
                                "Condition": {
                                    "Operator": "Equals",
                                    "Operands": [
                                        "MessagesInterrupted"
                                    ]
                                }
                            }
                        ]
                    },
                    "Type": "MessageParticipantIteratively"
                },
                {
                    "Identifier": "f6ea029e-aaee-418f-b65d-faf2a5594000",
                    "Parameters": {},
                    "Transitions": {},
                    "Type": "EndFlowExecution"
                },
                {
                    "Identifier": "bb25d7fc-cd15-44b6-8427-0e6e0d0358dc",
                    "Parameters": {
                        "CallbackNumber": "$.StoredCustomerInput"
                    },
                    "Transitions": {
                        "NextAction": "ff2c225e-0f66-4a87-bbd6-61746818db49",
                        "Errors": [
                            {
                                "NextAction": "ba9f1975-964d-4113-aa61-329f5227fe21",
                                "ErrorType": "InvalidCallbackNumber"
                            },
                            {
                                "NextAction": "ba9f1975-964d-4113-aa61-329f5227fe21",
                                "ErrorType": "CallbackNumberNotDialable"
                            }
                        ],
                        "Conditions": []
                    },
                    "Type": "UpdateContactCallbackNumber"
                },
                {
                    "Identifier": "96f7b261-2bf0-407e-bd5b-346e244eb9a1",
                    "Parameters": {
                        "Text": "Press 1 if you want to receieve a callback when an agent is available. Press 2 to remain in queue",
                        "StoreInput": "False",
                        "InputTimeLimitSeconds": "5"
                    },
                    "Transitions": {
                        "NextAction": "f6ea029e-aaee-418f-b65d-faf2a5594000",
                        "Errors": [
                            {
                                "NextAction": "f6ea029e-aaee-418f-b65d-faf2a5594000",
                                "ErrorType": "NoMatchingError"
                            },
                            {
                                "NextAction": "f6ea029e-aaee-418f-b65d-faf2a5594000",
                                "ErrorType": "NoMatchingCondition"
                            },
                            {
                                "NextAction": "f6ea029e-aaee-418f-b65d-faf2a5594000",
                                "ErrorType": "InputTimeLimitExceeded"
                            }
                        ],
                        "Conditions": [
                            {
                                "NextAction": "2ff07095-d5f5-48e8-9162-908eb7f1fb27",
                                "Condition": {
                                    "Operator": "Equals",
                                    "Operands": [
                                        "1"
                                    ]
                                }
                            },
                            {
                                "NextAction": "f6ea029e-aaee-418f-b65d-faf2a5594000",
                                "Condition": {
                                    "Operator": "Equals",
                                    "Operands": [
                                        "2"
                                    ]
                                }
                            }
                        ]
                    },
                    "Type": "GetParticipantInput"
                },
                {
                    "Identifier": "ba9f1975-964d-4113-aa61-329f5227fe21",
                    "Parameters": {
                        "Text": "The number entered is invalid. Please try again."
                    },
                    "Transitions": {
                        "NextAction": "2ff07095-d5f5-48e8-9162-908eb7f1fb27",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "2ff07095-d5f5-48e8-9162-908eb7f1fb27",
                    "Parameters": {
                        "Text": "Enter the number you would like to be called back at.",
                        "StoreInput": "True",
                        "InputTimeLimitSeconds": "5",
                        "InputValidation": {
                            "PhoneNumberValidation": {
                                "NumberFormat": "Local",
                                "CountryCode": "US"
                            }
                        }
                    },
                    "Transitions": {
                        "NextAction": "bb25d7fc-cd15-44b6-8427-0e6e0d0358dc",
                        "Errors": [
                            {
                                "NextAction": "ba9f1975-964d-4113-aa61-329f5227fe21",
                                "ErrorType": "NoMatchingError"
                            },
                            {
                                "NextAction": "ba9f1975-964d-4113-aa61-329f5227fe21",
                                "ErrorType": "InvalidPhoneNumber"
                            }
                        ],
                        "Conditions": []
                    },
                    "Type": "GetParticipantInput"
                },
                {
                    "Identifier": "5551df8f-cd35-4160-8ab4-b5d8b4a396c2",
                    "Type": "DisconnectParticipant",
                    "Parameters": {},
                    "Transitions": {}
                },
                {
                    "Identifier": "5a0bb403-5cae-4867-bb3d-f119b9a6c81a",
                    "Parameters": {
                        "Text": "Something went wrong. Goodbye."
                    },
                    "Transitions": {
                        "NextAction": "5551df8f-cd35-4160-8ab4-b5d8b4a396c2",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "ff2c225e-0f66-4a87-bbd6-61746818db49",
                    "Parameters": {
                        "Text": "You will be called back when the next agent is available."
                    },
                    "Transitions": {
                        "NextAction": "d82a6199-9105-4783-bc41-0bb9792b0c99",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "d82a6199-9105-4783-bc41-0bb9792b0c99",
                    "Parameters": {
                        "InitialCallDelaySeconds": "5",
                        "MaximumConnectionAttempts": "1",
                        "RetryDelaySeconds": "600"
                    },
                    "Transitions": {
                        "NextAction": "5551df8f-cd35-4160-8ab4-b5d8b4a396c2",
                        "Errors": [
                            {
                                "NextAction": "5a0bb403-5cae-4867-bb3d-f119b9a6c81a",
                                "ErrorType": "NoMatchingError"
                            }
                        ],
                        "Conditions": []
                    },
                    "Type": "CreateCallbackContact"
                }
            ]
        },
        "contactFlowLifeCycleStatus": "ACTIVE",
        "contactFlowStatus": "published",
        "contactFlowType": "customerQueue",
        "description": "Plays looping audio and offers a callback to the customer every thirty seconds",
        "isDefault": false,
        "lastUpdatedDate": 1693519536,
        "name": "Sample interruptible queue flow with callback",
        "organization": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f",
        "organizationArn": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f",
        "organizationResourceId": "ba1181ba-d526-46af-84b2-4ec3ec91e00f",
        "resourceArn": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/contact-flow/1767e091-750f-43a7-a08d-06d54f35b73f",
        "resourceId": "1767e091-750f-43a7-a08d-06d54f35b73f"
    };
}

function getFlowDefinition() {
    return {
        "arn": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/contact-flow/1a85f87a-9a67-4f70-87da-c80e2e70fc61",
        "contactFlowContent": {
            "Version": "2019-10-30",
            "StartAction": "4d36a741-bc87-4035-b3fa-9c8390e687ac",
            "Metadata": {
                "entryPointPosition": {
                    "x": 39,
                    "y": 15
                },
                "snapToGrid": false,
                "name": "Sample Lambda integration",
                "description": "Invokes a lambda function to determine information about the user.",
                "type": "contactFlow",
                "status": "published",
                "hash": "909d39914dc5b859e4ac1453125e1ae171d976a0fa59bc061d45daa12508d998",
                "ActionMetadata": {
                    "4d36a741-bc87-4035-b3fa-9c8390e687ac": {
                        "position": {
                            "x": 193,
                            "y": 50
                        },
                        "useDynamic": false
                    },
                    "7eefafd6-402f-4759-967c-b017ef5f3969": {
                        "position": {
                            "x": 150,
                            "y": 245
                        },
                        "dynamicMetadata": {},
                        "useDynamic": false
                    },
                    "431f29e2-cca7-44e4-a449-90a38c2d327b": {
                        "position": {
                            "x": 927,
                            "y": 566
                        },
                        "useDynamic": false
                    },
                    "7329da0c-3dcb-4661-a72e-95b6e841a4a4": {
                        "position": {
                            "x": 931,
                            "y": 361
                        },
                        "useDynamic": false
                    },
                    "35c77601-311e-4e0b-85a5-883381ac2655": {
                        "position": {
                            "x": 688,
                            "y": 388
                        },
                        "conditionMetadata": [
                            {
                                "id": "bd69bfb2-3df9-4d40-a16f-726604f9164c",
                                "operator": {
                                    "name": "Equals",
                                    "value": "Equals",
                                    "shortDisplay": "="
                                },
                                "value": "unknown"
                            }
                        ]
                    },
                    "68f1b094-8c1c-4231-879d-b106e53de281": {
                        "position": {
                            "x": 441,
                            "y": 121
                        },
                        "conditionMetadata": [
                            {
                                "id": "399633d0-0000-4fd8-b36d-95c76c636ca3",
                                "operator": {
                                    "name": "Equals",
                                    "value": "Equals",
                                    "shortDisplay": "="
                                },
                                "value": "CHAT"
                            },
                            {
                                "id": "78e8f1f1-6b7f-4f4c-a4e5-799781a386ba",
                                "operator": {
                                    "name": "Equals",
                                    "value": "Equals",
                                    "shortDisplay": "="
                                },
                                "value": "TASK"
                            }
                        ]
                    },
                    "5d737fb6-6df3-4e27-beff-eb3395bada65": {
                        "position": {
                            "x": 685,
                            "y": 37
                        },
                        "useDynamic": false
                    },
                    "1b9a1e90-a330-450b-85a9-dcad8ef3b045": {
                        "position": {
                            "x": 1188,
                            "y": 73
                        },
                        "useDynamic": false
                    },
                    "75a15841-1848-42a0-8933-e6baccb5ffaf": {
                        "position": {
                            "x": 703.0078125,
                            "y": 187.015625
                        }
                    },
                    "94cd8c74-9a86-41bd-8fe2-d08bc8f9e41e": {
                        "position": {
                            "x": 1209,
                            "y": 337
                        },
                        "useDynamic": false,
                        "ContactFlow": {
                            "id": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/contact-flow/8e56957e-5c43-46cd-950d-571f96d4ded7",
                            "text": "Sample inbound flow (first contact experience)"
                        }
                    },
                    "31dd3a3e-7d66-4829-9252-8ea344160f5e": {
                        "position": {
                            "x": 1462,
                            "y": 385
                        },
                        "useDynamic": false
                    },
                    "96f62f74-1905-40cd-acca-714c0782717a": {
                        "position": {
                            "x": 1726,
                            "y": 448
                        }
                    }
                }
            },
            "Actions": [
                {
                    "Identifier": "4d36a741-bc87-4035-b3fa-9c8390e687ac",
                    "Parameters": {
                        "Text": "Now performing a data dip using AWS Lambda. Based on your phone number, we will lookup the state you are calling from if you are on a voice call or tell you a fun fact if you are on chat."
                    },
                    "Transitions": {
                        "NextAction": "7eefafd6-402f-4759-967c-b017ef5f3969",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "7eefafd6-402f-4759-967c-b017ef5f3969",
                    "Parameters": {
                        "LambdaFunctionARN": "arn:aws:lambda:us-east-1:613787477748:function:state-lookup",
                        "InvocationTimeLimitSeconds": "4"
                    },
                    "Transitions": {
                        "NextAction": "68f1b094-8c1c-4231-879d-b106e53de281",
                        "Errors": [
                            {
                                "NextAction": "431f29e2-cca7-44e4-a449-90a38c2d327b",
                                "ErrorType": "NoMatchingError"
                            }
                        ],
                        "Conditions": []
                    },
                    "Type": "InvokeLambdaFunction"
                },
                {
                    "Identifier": "431f29e2-cca7-44e4-a449-90a38c2d327b",
                    "Parameters": {
                        "Text": "Sorry, we failed to find the state for your phone number's area code."
                    },
                    "Transitions": {
                        "NextAction": "1b9a1e90-a330-450b-85a9-dcad8ef3b045",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "7329da0c-3dcb-4661-a72e-95b6e841a4a4",
                    "Parameters": {
                        "Text": "Based on the number you are calling from, your area code is located in $.External.State"
                    },
                    "Transitions": {
                        "NextAction": "1b9a1e90-a330-450b-85a9-dcad8ef3b045",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "35c77601-311e-4e0b-85a5-883381ac2655",
                    "Parameters": {
                        "ComparisonValue": "$.External.State"
                    },
                    "Transitions": {
                        "NextAction": "7329da0c-3dcb-4661-a72e-95b6e841a4a4",
                        "Errors": [
                            {
                                "NextAction": "7329da0c-3dcb-4661-a72e-95b6e841a4a4",
                                "ErrorType": "NoMatchingCondition"
                            }
                        ],
                        "Conditions": [
                            {
                                "NextAction": "431f29e2-cca7-44e4-a449-90a38c2d327b",
                                "Condition": {
                                    "Operator": "Equals",
                                    "Operands": [
                                        "unknown"
                                    ]
                                }
                            }
                        ]
                    },
                    "Type": "Compare"
                },
                {
                    "Identifier": "68f1b094-8c1c-4231-879d-b106e53de281",
                    "Parameters": {
                        "ComparisonValue": "$.Channel"
                    },
                    "Transitions": {
                        "NextAction": "35c77601-311e-4e0b-85a5-883381ac2655",
                        "Errors": [
                            {
                                "NextAction": "35c77601-311e-4e0b-85a5-883381ac2655",
                                "ErrorType": "NoMatchingCondition"
                            }
                        ],
                        "Conditions": [
                            {
                                "NextAction": "5d737fb6-6df3-4e27-beff-eb3395bada65",
                                "Condition": {
                                    "Operator": "Equals",
                                    "Operands": [
                                        "CHAT"
                                    ]
                                }
                            },
                            {
                                "NextAction": "75a15841-1848-42a0-8933-e6baccb5ffaf",
                                "Condition": {
                                    "Operator": "Equals",
                                    "Operands": [
                                        "TASK"
                                    ]
                                }
                            }
                        ]
                    },
                    "Type": "Compare"
                },
                {
                    "Identifier": "5d737fb6-6df3-4e27-beff-eb3395bada65",
                    "Parameters": {
                        "Text": "Here is your fun fact: $.External.Fact"
                    },
                    "Transitions": {
                        "NextAction": "1b9a1e90-a330-450b-85a9-dcad8ef3b045",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "1b9a1e90-a330-450b-85a9-dcad8ef3b045",
                    "Parameters": {
                        "Text": "Now returning you to the main menu."
                    },
                    "Transitions": {
                        "NextAction": "94cd8c74-9a86-41bd-8fe2-d08bc8f9e41e",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "75a15841-1848-42a0-8933-e6baccb5ffaf",
                    "Parameters": {
                        "Attributes": {
                            "FunFact": "Here is your fun fact: $.External.Fact"
                        }
                    },
                    "Transitions": {
                        "NextAction": "94cd8c74-9a86-41bd-8fe2-d08bc8f9e41e",
                        "Errors": [
                            {
                                "NextAction": "94cd8c74-9a86-41bd-8fe2-d08bc8f9e41e",
                                "ErrorType": "NoMatchingError"
                            }
                        ],
                        "Conditions": []
                    },
                    "Type": "UpdateContactAttributes"
                },
                {
                    "Identifier": "94cd8c74-9a86-41bd-8fe2-d08bc8f9e41e",
                    "Parameters": {
                        "ContactFlowId": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/contact-flow/8e56957e-5c43-46cd-950d-571f96d4ded7"
                    },
                    "Transitions": {
                        "NextAction": "31dd3a3e-7d66-4829-9252-8ea344160f5e",
                        "Errors": [
                            {
                                "NextAction": "31dd3a3e-7d66-4829-9252-8ea344160f5e",
                                "ErrorType": "NoMatchingError"
                            }
                        ],
                        "Conditions": []
                    },
                    "Type": "TransferToFlow"
                },
                {
                    "Identifier": "31dd3a3e-7d66-4829-9252-8ea344160f5e",
                    "Parameters": {
                        "Text": "Failed to transfer back to main flow"
                    },
                    "Transitions": {
                        "NextAction": "96f62f74-1905-40cd-acca-714c0782717a",
                        "Errors": [],
                        "Conditions": []
                    },
                    "Type": "MessageParticipant"
                },
                {
                    "Identifier": "96f62f74-1905-40cd-acca-714c0782717a",
                    "Type": "DisconnectParticipant",
                    "Parameters": {},
                    "Transitions": {}
                }
            ]
        },
        "contactFlowLifeCycleStatus": "ACTIVE",
        "contactFlowStatus": "published",
        "contactFlowType": "contactFlow",
        "description": "Invokes a lambda function to determine information about the user.",
        "isDefault": false,
        "lastUpdatedDate": 1693519537,
        "name": "Sample Lambda integration",
        "organization": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f",
        "organizationArn": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f",
        "organizationResourceId": "ba1181ba-d526-46af-84b2-4ec3ec91e00f",
        "resourceArn": "arn:aws:connect:us-east-1:162798700688:instance/ba1181ba-d526-46af-84b2-4ec3ec91e00f/contact-flow/1a85f87a-9a67-4f70-87da-c80e2e70fc61",
        "resourceId": "1a85f87a-9a67-4f70-87da-c80e2e70fc61"
    };
}