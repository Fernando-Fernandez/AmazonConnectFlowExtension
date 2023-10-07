// set default dimensions
const SPACING = 1.20;
const MAX_WIDTH = 220;
const FONT_SIZE_HORIZONTAL = 6;
const WORD_WRAP_LIMIT = Number( MAX_WIDTH / FONT_SIZE_HORIZONTAL ) - 1;
const FONT_SIZE_VERTICAL = 17;
const SVG_NAMESPACE_URI = "http://www.w3.org/2000/svg";
const HEADER_HEIGHT = 25;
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

chrome.runtime.onMessage.addListener(
    function( request, sender, sendResponse ) {
        if( request.flow ) {
            setFlow( request.flow );
        }
    }
);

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

    // instantiate SVG element
    const flowSvg = document.createElementNS( SVG_NAMESPACE_URI, "svg" );
    flowSvg.setAttribute( "id", "theSvg" );
    flowSvg.setAttribute( "name", flowDefinition.name );
    flowSvg.setAttribute( "stroke", "darkGray" );
    flowSvg.setAttribute( "style", "overflow: scroll; width: 100%;" );

    // add CSS
    const svgCSS = document.createElementNS( SVG_NAMESPACE_URI, "style" );
    svgCSS.textContent = ".text { font: bold 16px sans-serif; stroke: none; dominant-baseline: middle; text-anchor: left; }"
        + ".smallText { font-size: 12px; font-family: sans-serif; stroke: none; }"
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
    let minX = 9999999, maxX = 0, maxY = 0;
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

        // create rectangles for headers of each flow element
        let headerRect = getNewRect( x, y );
        headerRect.setAttribute( "height", HEADER_HEIGHT );
        headerRect.setAttribute( "class", "headerRect" );

        // adjust header text to fit header rectangle
        let headerText = getNewText( x, y );
        headerText.textContent = type;
        let headerTextLength = Math.min( type.length * 9, MAX_WIDTH - 20 );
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
    flowSvg.setAttribute( "viewBox", `${minX - 10} 0 ${maxX + MAX_WIDTH - minX + 20} ${maxY}` );

    // create centered title
    let middleTitleX = ( maxX + MAX_WIDTH - minX ) / 2;
    let title = getNewText( middleTitleX, 10 );
    title.textContent = flowDefinition.name;
    title.setAttribute( "class", "title" );
    flowSvg.appendChild( title );

    // draw links between elements
    for( const [ key, action ] of actionMap ) {
        let id = action.Identifier;
        let nextId = action.Transitions.NextAction;

        // get coordinates from source element
        let srcRectangle = action.rectangle;

        // draw lines for errors if any
        let errorIndex = 0;
        action.Transitions.Errors?.filter( v => v.NextAction !== nextId )
                                .map( ( v, i ) => {
                                    return { "NextAction":  v.NextAction, "ErrorType": v.ErrorType };
                                } )
                                .forEach( v => {
                                    let tgtRectangle = actionMap.get( v.NextAction )?.rectangle;

                                    let line = getNewLineBetweenRects( srcRectangle, tgtRectangle );
                                    line.setAttribute( "stroke", "lightCoral" );
                                    flowSvg.appendChild( line );

                                    // set text to middle point of the line
                                    let middleX = line.getAttribute( "middleX" ) - 40 - errorIndex * 12;
                                    let middleY = line.getAttribute( "middleY" ) - 10 - errorIndex * 12;

                                    // add text to the error line
                                    let errorText = getNewText( middleX, middleY );
                                    // errorText.textContent = v.ErrorType;
                                    errorText.setAttribute( "class", "smallText" );
                                    errorText.setAttribute( "fill", "red" );
                                    flowSvg.appendChild( errorText );

                                    // word wrap line error text
                                    let wordWrapLimit = ( line.getAttribute( "x2" ) - line.getAttribute( "x1" ) ) / 6;
                                    let rows = wordWrapTextIntoRows( v.ErrorType, wordWrapLimit );
                                    let textRows = rows.length;
                                    // create tspans for each row
                                    for( let i = 0; i < rows.length; i++ ) {
                                        let currentRow = rows[ i ];
                                        // create tspan
                                        const textRowY = i * FONT_SIZE_VERTICAL + middleY + 15;
                                        let tspan = getNewTspan( middleX, textRowY, currentRow );
                                        tspan.setAttribute( "fill", "red" );
                                        errorText.appendChild( tspan );
                                    }

                                    errorIndex ++;
                                } );

        // draw lines for conditions if any
        let conditionIndex = 0;
        action.Transitions.Conditions?.filter( v => v.NextAction !== nextId )
                                .map( ( v, i ) => {
                                    return { "NextAction":  v.NextAction, "Condition": `${v.Condition.Operator} ${v.Condition.Operands}` };
                                } )
                                .forEach( v => {
                                    let tgtRectangle = actionMap.get( v.NextAction )?.rectangle;

                                    let line = getNewLineBetweenRects( srcRectangle, tgtRectangle );
                                    flowSvg.appendChild( line );

                                    // set text to middle point of the line
                                    let middleX = line.getAttribute( "middleX" ) - 35 - conditionIndex * 20;
                                    let middleY = line.getAttribute( "middleY" ) - 10 - conditionIndex * 20;

                                    // add text to the condition line
                                    let conditionText = getNewText( middleX, middleY );
                                    // conditionText.textContent = v.Condition;
                                    conditionText.setAttribute( "class", "smallText" );
                                    conditionText.setAttribute( "stroke", "white" );
                                    flowSvg.appendChild( conditionText );

                                    // word wrap line condition text
                                    let wordWrapLimit = ( line.getAttribute( "x2" ) - line.getAttribute( "x1" ) ) / 6;
                                    let rows = wordWrapTextIntoRows( v.Condition, wordWrapLimit );
                                    let textRows = rows.length;
                                    // create tspans for each row
                                    for( let i = 0; i < rows.length; i++ ) {
                                        let currentRow = rows[ i ];
                                        // create tspan
                                        const textRowY = i * FONT_SIZE_VERTICAL + middleY + 15;
                                        let tspan = getNewTspan( middleX, textRowY, currentRow );
                                        conditionText.appendChild( tspan );
                                    }

                                    conditionIndex ++;
                                } );

        if( ! nextId ) {
            continue;
        }

        // draw line for default path
        let tgtRectangle = actionMap.get( nextId )?.rectangle;
        let line = getNewLineBetweenRects( srcRectangle, tgtRectangle );
        line.setAttribute( "stroke", "green" );
        flowSvg.appendChild( line );
    }
}

function wordWrapTextIntoRows( text, wordWrapLimit ) {
    // word wrapping
    let wordWrapArray = [];
    let wordArray = text.split( " " );
    let currentRow = wordArray[ 0 ];
    let wordIndex = 1;
    let currentWord = wordArray[ wordIndex ];
    while( wordIndex < wordArray.length ) {
        // check if text has a line break encoded
        if( currentWord.includes( "|" ) ) {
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
        if( currentWord.length >= wordWrapLimit ) {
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

function getNewLine( x, y, x2, y2 ) {
    let line = document.createElementNS( SVG_NAMESPACE_URI, "line" );
    line.setAttribute( "x1", x );
    line.setAttribute( "y1", y );
    line.setAttribute( "x2", x2 );
    line.setAttribute( "y2", y2 );
    line.setAttribute( "stroke-width", 3 );
    // calculate middle point and store it
    line.setAttribute( "middleX", parseInt( x + ( x2 - x ) / 2 ) );
    line.setAttribute( "middleY", parseInt( y + ( y2 - y ) / 2 ) );
    return line;
}

function getNewLineBetweenRects( srcRectangle, tgtRectangle ) {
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
        if( tgtRectangle.x - srcRectangle.x < 0 ) {
            // link left of src to bottom of tgt
            x1 = srcRectangle.x;
            y1 = srcRectangle.y + halfSrcHeight;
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

    // create line with arrow
    let line = getNewLine( x1, y1, x2, y2 );
    line.setAttribute( "marker-end", "url(#arrow)" );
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