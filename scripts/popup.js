// set default dimensions
const SPACE_INCREASE_FACTOR = 1.25; // from 1.2
const RECT_PADDING = 0;
const MAX_RECT_WIDTH = 220;
const ELEMENT_CORNER_RADIUS = 6; // outer-corner rounding for flow elements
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
// orthogonal connector routing
const OBSTACLE_CLEARANCE = 14;   // gap a connector keeps from element rectangles
const LANE_SPACING = 21;         // spacing between parallel connectors on one side
const LANE_EDGE_PAD = 14;        // offset of the first lane from the element corner
const MAX_BODY_HEIGHT = 220;     // cap on element growth to seat incoming lanes
// column reflow: widen inter-column gaps so vertical connector lanes have room
const COLUMN_CLUSTER_TOLERANCE = 80; // elements within this x-range form one column
const MIN_LANE_WIDTH = 36;           // horizontal room reserved per vertical lane in a gap
// ACTION_TYPE_MAP and the pure description/word-wrap/payload helpers are
// provided by scripts/flowUtils.js, loaded before this script in popup.html.
// chrome.storage keys: the selected provider, plus a per-provider key and model
const PROVIDER_PREF_KEY = 'aiProvider';
const providerKeyName = ( id ) => `key_${ id }`;
const providerModelName = ( id ) => `model_${ id }`;
// key used by versions before multi-provider support; the OpenAI key migrates from it
const LEGACY_OPENAI_KEY = 'openAIKey';
// latest flow data, captured per render for the Markdown export
let lastFlowTable = '';        // the Markdown element table (also fed to the AI)
let lastContactFlowContent;    // parsed content, for summary + linter in the doc
let lastFlowName = '';
let lastFlowDescription = '';
let lastSvgMarkup = '';        // serialized diagram, set once the SVG view renders
let lastAiResponse = '';       // last successful AI answer, if any
let lastFlowKey = '';          // identity of the captured flow, to drop stale caches

// resolves a provider's stored API key. For openai, falls back to the legacy
// 'openAIKey' entry saved by older versions and migrates it forward so later
// lookups use the per-provider key.
function getProviderKey( providerId ) {
    const name = providerKeyName( providerId );
    return chrome.storage.local.get( [ name, LEGACY_OPENAI_KEY ] ).then( stored => {
        let key = stored?.[ name ];
        if( ! key && providerId === "openai" && stored?.[ LEGACY_OPENAI_KEY ] ) {
            key = stored[ LEGACY_OPENAI_KEY ];
            chrome.storage.local.set( { [ name ]: key } );
            chrome.storage.local.remove( LEGACY_OPENAI_KEY );
        }
        return key;
    } );
}

// wire button events
document.getElementById( "zoomIn" ).addEventListener( 'click', function() { zoomIn(); } );
document.getElementById( "zoomOut" ).addEventListener( 'click', function() { zoomOut(); } );
document.getElementById( "printSvg" ).addEventListener( 'click', function() { printSvg(); } );
document.getElementById( "save" ).addEventListener( 'click', function() { save(); } );
document.getElementById( "exportMd" ).addEventListener( 'click', function() { exportMarkdown(); } );
document.getElementById( "exportMdSvg" ).addEventListener( 'click', function() { exportMarkdown(); } );

document.getElementById( "flow" ).addEventListener( 'dblclick', function() {
    zoomIn();
    document.getElementById( "theSvg" ).scrollTo( 0, 1000 );
} );

document.getElementById( "setKey" ).addEventListener( 'click', function() { setKey(); } );
document.getElementById( "askAI" ).addEventListener( 'click', function() { askAI(); } );
document.getElementById( "openSetup" ).addEventListener( 'click', function() {
    document.getElementById( "setupStatus" ).innerText = "";
    document.getElementById( "setupDialog" ).showModal();
} );
document.getElementById( "providerSelect" ).addEventListener( 'change', function() { onProviderChange(); } );
document.getElementById( "modelSelect" ).addEventListener( 'change', function() {
    const providerId = document.getElementById( "providerSelect" ).value;
    chrome.storage.local.set( { [ providerModelName( providerId ) ]: document.getElementById( "modelSelect" ).value } );
    updateActiveConfig();
} );
initProviderUI();
initQuickPrompts();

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

// Groups elements into vertical columns by x and widens each inter-column gap so the
// vertical connector lanes crossing it have at least MIN_LANE_WIDTH of room. Columns
// only move right (Y is never touched); the orthogonal router re-routes from the new
// positions automatically. Mutates each action's position.x in place.
function reflowColumnsForLanes( actionMap ) {
    if( typeof clusterColumns !== "function" || typeof computeColumnReflow !== "function" ) {
        return;
    }
    const values = [ ...actionMap.values() ].filter( a => a.position?.x != undefined );
    if( values.length < 2 ) {
        return;
    }

    // element rectangles in screen space (same scaling the renderer applies)
    const elements = values.map( a => ( {
        id: a.Identifier,
        x: a.position.x * SPACE_INCREASE_FACTOR,
        width: MAX_RECT_WIDTH,
    } ) );

    // connectors: every transition that leaves an element for another known
    // element. Mirror the draw step's de-duplication exactly: one connector per
    // condition/error edge, plus the NextAction success edge only when no
    // condition/error already targets it (the renderer's nextIdDrawn check).
    // Counting NextAction unconditionally — common when a NoMatchingError or
    // default condition reuses it — would reserve a lane that is never drawn yet
    // still shifts every following column to the right.
    const connectors = [];
    for( const a of values ) {
        const t = a.Transitions;
        if( ! t ) {
            continue;
        }
        const targets = [];
        let nextDrawn = false;
        for( const c of t.Conditions || [] ) {
            if( c.NextAction ) {
                targets.push( c.NextAction );
                if( c.NextAction === t.NextAction ) nextDrawn = true;
            }
        }
        for( const e of t.Errors || [] ) {
            if( e.NextAction ) {
                targets.push( e.NextAction );
                if( e.NextAction === t.NextAction ) nextDrawn = true;
            }
        }
        if( t.NextAction && ! nextDrawn ) {
            targets.push( t.NextAction );
        }
        for( const tgt of targets ) {
            if( actionMap.has( tgt ) ) {
                connectors.push( { src: a.Identifier, tgt } );
            }
        }
    }

    const columns = clusterColumns( elements, COLUMN_CLUSTER_TOLERANCE );
    const newLeft = computeColumnReflow( columns, connectors, MIN_LANE_WIDTH, OBSTACLE_CLEARANCE );

    // apply each column's horizontal shift back in metadata units (Y unchanged)
    columns.forEach( ( col, i ) => {
        const shift = ( newLeft[ i ] - col.left ) / SPACE_INCREASE_FACTOR;
        if( ! shift ) {
            return;
        }
        for( const id of col.ids ) {
            const a = actionMap.get( id );
            if( a && a.position ) {
                a.position = { ...a.position, x: a.position.x + shift };
            }
        }
    } );
}

function setFlow( flowDefinition, displayType ) {
    // console.log( displayType );
    let contactFlowContent = flowDefinition.contactFlowContent;
    let startAction = contactFlowContent?.StartAction;

    // collect element positions in a map
    let actionPosMap = new Map();
    for( let attribute in contactFlowContent.Metadata?.ActionMetadata ) {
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

    // widen inter-column gaps so the vertical connector lanes that cross them have room
    reflowColumnsForLanes( actionMap );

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
    let defTop = document.getElementById( "defTop" );
    let flowSvg = document.getElementById( "theSvg" );
    let flowTableContainer = document.getElementById( "flowTableContainer" );
    if( displayType === "Flow Definition" ) {
        if( flowButtonBar ) {
            flowButtonBar.style.display = "none";
        }
        if( flowSvg ) {
            flowSvg.style.display = "none";
        }
        if( defTop ) {
            defTop.style.display = "grid";
        }

        // populate the left-hand summary card and validation findings
        renderFlowSummary( flowName, flowDescription, contactFlowContent.Actions );
        renderFlowLint( contactFlowContent );

    } else {
        flowButtonBar.style.display = "flex";
        if( defTop ) {
            defTop.style.display = "none";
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

    // capture the latest flow data for Markdown export, on every render, so
    // export works from either the diagram or the definition view
    lastContactFlowContent = contactFlowContent;
    lastFlowName = flowName;
    lastFlowDescription = flowDescription;
    lastFlowTable = stepByStepMDTable;

    // when a different flow is loaded, drop the export-only caches that belong to
    // the previous flow (StartAction is a per-flow GUID). They are repopulated
    // only if regenerated for this flow: the SVG when its diagram renders, the AI
    // summary on the next answer. The same flow (e.g. toggling views) keeps them.
    const flowKey = `${ contactFlowContent?.StartAction ?? '' }|${ flowName ?? '' }`;
    if( flowKey !== lastFlowKey ) {
        lastSvgMarkup = '';
        lastAiResponse = '';
        lastFlowKey = flowKey;
    }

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

        // add the table to the document
        flowDivElement.appendChild( flowTableContainer );

        // clear any previous AI output when (re)opening the definition view
        document.getElementById( "response" ).innerText = '';
        document.getElementById( "error" ).innerText = '';

        return;
    }

    // create rectangles for each flow element
    // count incoming/outgoing connectors per element so a short element can grow tall
    // enough to seat the lanes fanning into its left edge or out of its right edge
    let incomingCounts = countIncomingConnectors( actionArray );
    let outgoingCounts = countOutgoingConnectors( actionArray );
    let minX = 9999999, minY = 9999999, maxX = 0, maxY = 0;
    for( const [ identifier, action ] of actionMap ) {
        if( action.position?.x == undefined ) {
            continue;
        }

        let description = action.elementDescription;
        // surface branch comparison values (e.g. Check contact attributes) inside
        // the element; " | " is the word-wrap line-break marker, so each lands on
        // its own row in the rectangle
        let conditionSummary = getConditionSummary( action );
        if( conditionSummary ) {
            description += ' | ' + conditionSummary;
        }
        let type = action.typeDescription;

        let x = action.position.x * SPACE_INCREASE_FACTOR;
        let y = action.position.y * SPACE_INCREASE_FACTOR;

        // keep track of dimensions of flow to set viewbox later
        maxX = Math.max( x, maxX );
        maxY = Math.max( y, maxY );
        minX = Math.min( x, minX );
        minY = Math.min( y, minY );

        // header: round only the top corners so it joins the body seamlessly
        let headerRect = getNewRoundedRect( x, y, HEADER_HEIGHT,
            { tl: ELEMENT_CORNER_RADIUS, tr: ELEMENT_CORNER_RADIUS, br: 0, bl: 0 }, "headerRect" );
        headerRect.setAttribute( "identifier", action.Identifier );

        // adjust header text to fit header rectangle
        let headerText = getNewText( x, y );
        headerText.textContent = type;
        let headerTextLength = Math.min( type.length * HEADER_FONT_WIDTH, MAX_RECT_WIDTH - 20 );
        headerText.setAttribute( "textLength", headerTextLength );
        headerText.setAttribute( "lengthAdjust", "spacingAndGlyphs" );

        // position next rectangle below header
        let descriptionRectY = y + HEADER_HEIGHT;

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

        // set rect height to fit the word wrapped text, and grow it (capped) so the
        // lanes fanning into the left edge or out of the right edge have room to spread
        let rectHeight = Math.max( textRows * FONT_HEIGHT + 7, 20 );
        const incoming = incomingCounts.get( action.Identifier ) || 0;
        const outgoing = outgoingCounts.get( action.Identifier ) || 0;
        const lanes = Math.max( incoming, outgoing );
        const lanesHeight = LANE_EDGE_PAD + lanes * LANE_SPACING;
        rectHeight = Math.max( rectHeight, Math.min( lanesHeight, MAX_BODY_HEIGHT ) );
        // body: round only the bottom corners
        let rect = getNewRoundedRect( x, descriptionRectY, rectHeight,
            { tl: 0, tr: 0, br: ELEMENT_CORNER_RADIUS, bl: ELEMENT_CORNER_RADIUS }, "rect" );
        rect.setAttribute( "identifier", action.Identifier );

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

    // draw transitions/links between elements with the orthogonal router. Every
    // element rectangle is an obstacle the connectors route around.
    const obstacles = [ ...actionMap.values() ]
        .map( a => a.rectangle )
        .filter( r => r && r.x != undefined );

    // collect every connector first so lanes can be centered per side
    const connectors = [];
    for( const [ key, action ] of actionMap ) {
        const srcRect = action.rectangle;
        if( ! srcRect ) {
            continue;
        }
        const nextId = action.Transitions?.NextAction;
        let nextIdDrawn = false;
        for( const v of action.transitionArray ) {
            const tgtRect = actionMap.get( v.NextAction )?.rectangle;
            if( ! tgtRect ) {
                continue;
            }
            const isSuccess = ( v.NextAction == nextId );
            connectors.push( { srcRect, tgtRect, text: v.Text, isSuccess, type: v.Type } );
            if( isSuccess ) {
                nextIdDrawn = true;
            }
        }
        if( nextId && ! nextIdDrawn ) {
            const tgtRect = actionMap.get( nextId )?.rectangle;
            if( tgtRect ) {
                connectors.push( { srcRect, tgtRect, text: "", isSuccess: true, type: null } );
            }
        }
    }

    // tally per-side counts so each side's lanes can be centered on the element
    for( const c of connectors ) {
        c.toRight = c.tgtRect.x >= c.srcRect.x2 - 20;
        if( c.toRight ) {
            c.srcRect.outgoingRightTotal = ( c.srcRect.outgoingRightTotal || 0 ) + 1;
            c.tgtRect.incomingLeftTotal = ( c.tgtRect.incomingLeftTotal || 0 ) + 1;
        } else {
            c.srcRect.outgoingBottomTotal = ( c.srcRect.outgoingBottomTotal || 0 ) + 1;
            c.tgtRect.incomingTopTotal = ( c.tgtRect.incomingTopTotal || 0 ) + 1;
        }
    }

    // assign lane slots to minimize crossings: order each element's outgoing
    // lanes by where their target sits, and its incoming lanes by where their
    // source sits. Right/left edges fan vertically (sort by Y); bottom/top edges
    // fan horizontally (sort by X). Slot 0 is the top/left-most lane.
    assignLanesByPosition( connectors );

    for( const c of connectors ) {
        const lineColor = c.isSuccess ? SUCCESS_LINE_COLOR
            : ( c.type === "Error" ? ERROR_LINE_COLOR : NORMAL_LINE_COLOR );
        const textColor = c.isSuccess ? SUCCESS_TEXT_COLOR
            : ( c.type === "Error" ? ERROR_TEXT_COLOR : NORMAL_TEXT_COLOR );
        drawConnector( c.srcRect, c.tgtRect, c.text, lineColor, textColor, obstacles, flowSvg, c.srcLaneIdx, c.tgtLaneIdx );
    }

    // capture the rendered diagram so Markdown export can embed it
    if( flowSvg ) {
        flowSvg.setAttribute( "xmlns", SVG_NAMESPACE_URI );
        lastSvgMarkup = flowSvg.outerHTML;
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

function clampToEdge( value, lo, hi ) {
    if( hi < lo ) {
        return lo;
    }
    return Math.max( lo, Math.min( hi, value ) );
}

// centered offset for lane `index` of `total` lanes: a single connector lands
// dead-center (offset 0), the rest fan out symmetrically around the center
function laneOffset( index, total ) {
    return ( index - ( ( total || 1 ) - 1 ) / 2 ) * LANE_SPACING;
}

// assigns each connector a source-side and target-side lane index so lanes
// sharing an element edge are ordered by the opposite endpoint's position, which
// keeps parallel connectors from crossing. Right/left edges fan vertically (order
// by the other rect's center Y); bottom/top edges fan horizontally (by center X).
// Slot 0 is the top-most / left-most lane.
function assignLanesByPosition( connectors ) {
    const cy = r => ( r.y + HEADER_HEIGHT + r.y2 ) / 2;
    const cx = r => ( r.x + r.x2 ) / 2;
    const srcRight = new Map(), srcBottom = new Map();
    const tgtLeft = new Map(), tgtTop = new Map();
    const push = ( map, key, c ) => {
        let arr = map.get( key );
        if( ! arr ) {
            arr = [];
            map.set( key, arr );
        }
        arr.push( c );
    };
    for( const c of connectors ) {
        if( c.toRight ) {
            push( srcRight, c.srcRect, c );
            push( tgtLeft, c.tgtRect, c );
        } else {
            push( srcBottom, c.srcRect, c );
            push( tgtTop, c.tgtRect, c );
        }
    }
    const order = ( map, keyFn, assign ) => {
        for( const arr of map.values() ) {
            arr.sort( ( a, b ) => keyFn( a ) - keyFn( b ) );
            arr.forEach( ( c, i ) => assign( c, i ) );
        }
    };
    order( srcRight,  c => cy( c.tgtRect ), ( c, i ) => c.srcLaneIdx = i );
    order( srcBottom, c => cx( c.tgtRect ), ( c, i ) => c.srcLaneIdx = i );
    order( tgtLeft,   c => cy( c.srcRect ), ( c, i ) => c.tgtLaneIdx = i );
    order( tgtTop,    c => cx( c.srcRect ), ( c, i ) => c.tgtLaneIdx = i );
}

function segmentBlocked( a, b, obstacles ) {
    for( const r of obstacles ) {
        if( segmentCrossesRect( a.x, a.y, b.x, b.y, r ) ) {
            return true;
        }
    }
    return false;
}

// builds a clean orthogonal route that bends in a single channel in the gap
// between source and target — a vertical channel for a rightward connector, a
// horizontal one for a downward connector — positioned by the source lane so a
// lone connector bends mid-gap and several fan out middle-first. Returns the
// points if no segment crosses an element, otherwise null (caller routes around).
function tryChannelRoute( exitPoint, entryPoint, srcRect, tgtRect, targetToRight, channel, obstacles ) {
    const frac = ( channel.idx + 1 ) / ( channel.total + 1 );
    let pts;
    if( targetToRight ) {
        const gapLeft = srcRect.x2 + OBSTACLE_CLEARANCE;
        const gapRight = tgtRect.x - OBSTACLE_CLEARANCE;
        if( gapRight <= gapLeft ) {
            return null;
        }
        const cx = Math.round( gapLeft + frac * ( gapRight - gapLeft ) );
        pts = [ exitPoint, { x: cx, y: exitPoint.y }, { x: cx, y: entryPoint.y }, entryPoint ];
    } else {
        const gapTop = srcRect.y2 + OBSTACLE_CLEARANCE;
        const gapBottom = tgtRect.y - OBSTACLE_CLEARANCE;
        if( gapBottom <= gapTop ) {
            return null;
        }
        const cy = Math.round( gapTop + frac * ( gapBottom - gapTop ) );
        pts = [ exitPoint, { x: exitPoint.x, y: cy }, { x: entryPoint.x, y: cy }, entryPoint ];
    }
    pts = dedupePoints( pts );
    for( let i = 1; i < pts.length; i++ ) {
        if( segmentBlocked( pts[ i - 1 ], pts[ i ], obstacles ) ) {
            return null;
        }
    }
    return pts;
}

function dedupePoints( points ) {
    const out = [];
    for( const p of points ) {
        const last = out[ out.length - 1 ];
        if( ! last || last.x !== p.x || last.y !== p.y ) {
            out.push( p );
        }
    }
    return out;
}

// routes and draws one connector. Connectors leave the source from its bottom
// or right side and enter the target at its top or left side (each lane offset
// so parallel connectors don't overlap), then the orthogonal router finds a
// path between the stub endpoints that avoids every element.
function drawConnector( srcRect, tgtRect, lineText, lineColor, textColor, obstacles, flowSvg, srcLaneIdx, tgtLaneIdx ) {
    const targetToRight = tgtRect.x >= srcRect.x2 - 20;

    // exit on the source's bottom or right side; lane ordered by target position
    let exitPoint, routeStart, channel;
    if( targetToRight ) {
        const total = srcRect.outgoingRightTotal || 1;
        const idx = srcLaneIdx ?? 0;
        const midY = ( srcRect.y + HEADER_HEIGHT + srcRect.y2 ) / 2;
        const ey = clampToEdge( midY + laneOffset( idx, total ), srcRect.y + HEADER_HEIGHT + 5, srcRect.y2 - 5 );
        exitPoint = { x: srcRect.x2, y: ey };
        routeStart = { x: srcRect.x2 + OBSTACLE_CLEARANCE, y: ey };
        channel = { idx, total };
    } else {
        const total = srcRect.outgoingBottomTotal || 1;
        const idx = srcLaneIdx ?? 0;
        const midX = ( srcRect.x + srcRect.x2 ) / 2;
        const ex = clampToEdge( midX + laneOffset( idx, total ), srcRect.x + 5, srcRect.x2 - 5 );
        exitPoint = { x: ex, y: srcRect.y2 };
        routeStart = { x: ex, y: srcRect.y2 + OBSTACLE_CLEARANCE };
        channel = { idx, total };
    }

    let entryPoint, routeEnd, entryChannel;
    if( targetToRight ) {
        const total = tgtRect.incomingLeftTotal || 1;
        const idx = tgtLaneIdx ?? 0;
        const midY = ( tgtRect.y + HEADER_HEIGHT + tgtRect.y2 ) / 2;
        const ny = clampToEdge( midY + laneOffset( idx, total ), tgtRect.y + HEADER_HEIGHT + 5, tgtRect.y2 - 5 );
        entryPoint = { x: tgtRect.x, y: ny };
        routeEnd = { x: tgtRect.x - OBSTACLE_CLEARANCE, y: ny };
        entryChannel = { idx, total };
    } else {
        const total = tgtRect.incomingTopTotal || 1;
        const idx = tgtLaneIdx ?? 0;
        const midX = ( tgtRect.x + tgtRect.x2 ) / 2;
        const nx = clampToEdge( midX + laneOffset( idx, total ), tgtRect.x + 5, tgtRect.x2 - 5 );
        entryPoint = { x: nx, y: tgtRect.y };
        routeEnd = { x: nx, y: tgtRect.y - OBSTACLE_CLEARANCE };
        entryChannel = { idx, total };
    }

    // prefer a clean route that bends in a channel placed in the gap (middle of
    // the gap for a lone connector, fanned out middle-first for several); fall
    // back to the obstacle-avoiding router when that channel is blocked
    // bend in the channel of whichever side has more parallel connectors: the
    // source's outgoing fan when it branches, or the target's incoming fan when
    // many connectors converge (so they don't all stack in one mid-gap column)
    const bendChannel = ( entryChannel.total > channel.total ) ? entryChannel : channel;
    let points = tryChannelRoute( exitPoint, entryPoint, srcRect, tgtRect, targetToRight, bendChannel, obstacles );
    if( ! points ) {
        const route = routeOrthogonal( routeStart, routeEnd, obstacles, OBSTACLE_CLEARANCE );
        points = dedupePoints( [ exitPoint, ...route, entryPoint ] );
    }

    const polyline = document.createElementNS( SVG_NAMESPACE_URI, "polyline" );
    polyline.setAttribute( "points", points.map( p => `${ Math.round( p.x ) },${ Math.round( p.y ) }` ).join( " " ) );
    polyline.setAttribute( "marker-end", "url(#arrow)" );
    polyline.setAttribute( "stroke", lineColor );

    const g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
    g.setAttribute( "class", "polyline" );
    g.appendChild( polyline );

    if( lineText ) {
        const mid = pickLabelPoint( points, obstacles );
        const textElement = getNewText( mid.x, mid.y );
        textElement.setAttribute( "class", "smallText" );
        textElement.setAttribute( "stroke", textColor );
        textElement.setAttribute( "fill", textColor );
        const rows = wordWrapTextIntoRows( lineText, LINE_WORD_WRAP_LIMIT );
        for( let i = 0; i < rows.length; i++ ) {
            const tspan = getNewTspan( mid.x, mid.y + i * FONT_HEIGHT + OFFSET_TEXT_TO_LINE_Y, rows[ i ] );
            tspan.setAttribute( "fill", textColor );
            textElement.appendChild( tspan );
        }
        g.appendChild( textElement );
    }

    flowSvg.appendChild( g );
}

// builds an SVG path for a rectangle that rounds only the requested corners
// (radii in corners.{tl,tr,br,bl}); a 0 radius draws a square corner. This lets
// the header round its top corners and the body its bottom corners so the two
// rects meet on a straight seam.
function getRoundedRectPath( x, y, width, height, corners ) {
    const tl = corners.tl || 0, tr = corners.tr || 0, br = corners.br || 0, bl = corners.bl || 0;
    const x2 = x + width, y2 = y + height;
    let d = `M ${ x + tl } ${ y }`;
    d += ` L ${ x2 - tr } ${ y }`;
    if( tr ) { d += ` A ${ tr } ${ tr } 0 0 1 ${ x2 } ${ y + tr }`; }
    d += ` L ${ x2 } ${ y2 - br }`;
    if( br ) { d += ` A ${ br } ${ br } 0 0 1 ${ x2 - br } ${ y2 }`; }
    d += ` L ${ x + bl } ${ y2 }`;
    if( bl ) { d += ` A ${ bl } ${ bl } 0 0 1 ${ x } ${ y2 - bl }`; }
    d += ` L ${ x } ${ y + tl }`;
    if( tl ) { d += ` A ${ tl } ${ tl } 0 0 1 ${ x + tl } ${ y }`; }
    d += ` Z`;
    return d;
}

function getNewRoundedRect( x, y, height, corners, className ) {
    let path = document.createElementNS( SVG_NAMESPACE_URI, "path" );
    path.setAttribute( "d", getRoundedRectPath( x + RECT_PADDING, y + RECT_PADDING,
        MAX_RECT_WIDTH - RECT_PADDING, height, corners ) );
    path.setAttribute( "class", className );
    return path;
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

// triggers a browser download of text content
function downloadFile( filename, content, mimeType ) {
    const blob = new Blob( [ content ], { type: mimeType } );
    const url = URL.createObjectURL( blob );
    const link = document.createElement( "a" );
    link.href = url;
    link.download = filename;
    document.body.appendChild( link );
    link.click();
    document.body.removeChild( link );
    URL.revokeObjectURL( url );
}

// exports the flow documentation (summary + validation + AI summary + element
// table + diagram, whichever are available) as a Markdown file
function exportMarkdown() {
    const errorSpan = document.getElementById( "error" );
    if( ! lastContactFlowContent ) {
        if( errorSpan ) {
            errorSpan.style.color = "#c62828";
            errorSpan.innerText = "Open a flow first.";
        }
        return;
    }

    const markdown = buildMarkdownDoc( {
        flowName: lastFlowName,
        flowDescription: lastFlowDescription,
        contactFlowContent: lastContactFlowContent,
        mdTable: lastFlowTable,
        aiSummary: lastAiResponse,
        svgMarkup: lastSvgMarkup,
    } );

    const safeName = ( lastFlowName || "flow" ).replace( /^(Contact flow|Module):\s*/i, "" ).trim()
        .replace( /[^a-z0-9._-]+/gi, "_" ) || "flow";
    downloadFile( `${ safeName }.md`, markdown, "text/markdown;charset=utf-8" );
}

function escapeHtml( value ) {
    return String( value ?? "" )
        .replaceAll( "&", "&amp;" )
        .replaceAll( "<", "&lt;" )
        .replaceAll( ">", "&gt;" )
        .replaceAll( '"', "&quot;" );
}

// renders the left-hand summary card: name, description, counts, and a
// breakdown of element types
function renderFlowSummary( flowName, flowDescription, actions ) {
    const el = document.getElementById( "flowSummary" );
    if( ! el ) {
        return;
    }
    const summary = summarizeActions( actions );
    const typeRows = Object.entries( summary.typeCounts )
        .sort( ( a, b ) => b[ 1 ] - a[ 1 ] )
        .map( ( [ type, count ] ) =>
            `<div class="type-row"><span>${ escapeHtml( type ) }</span><span>${ count }</span></div>` )
        .join( "" );

    el.innerHTML =
        `<div class="summary-name">${ escapeHtml( flowName ) }</div>`
        + ( flowDescription ? `<div class="summary-desc">${ escapeHtml( flowDescription ) }</div>` : "" )
        + `<div class="summary-stats">`
        + `<div class="stat"><div class="num">${ summary.actionCount }</div><div class="lbl">Blocks</div></div>`
        + `<div class="stat"><div class="num">${ summary.transitionCount }</div><div class="lbl">Branches</div></div>`
        + `<div class="stat"><div class="num">${ Object.keys( summary.typeCounts ).length }</div><div class="lbl">Types</div></div>`
        + `</div>`
        + `<div class="type-list">${ typeRows }</div>`;
}

// runs the static linter and renders its findings under the summary
function renderFlowLint( contactFlowContent ) {
    const el = document.getElementById( "flowLint" );
    if( ! el ) {
        return;
    }
    const findings = lintFlow( contactFlowContent );
    if( ! findings.length ) {
        el.innerHTML = `<div class="lint-clean">&#10003; No validation issues found.</div>`;
        return;
    }

    const rank = { error: 0, warning: 1, info: 2 };
    findings.sort( ( a, b ) => rank[ a.severity ] - rank[ b.severity ] );

    const counts = findings.reduce( ( map, f ) => {
        map[ f.severity ] = ( map[ f.severity ] || 0 ) + 1;
        return map;
    }, {} );
    const summary = [ "error", "warning", "info" ]
        .filter( s => counts[ s ] )
        .map( s => `${ counts[ s ] } ${ s }${ counts[ s ] > 1 ? "s" : "" }` )
        .join( ", " );

    const rows = findings.map( f =>
        `<div class="lint-row lint-${ f.severity }"><span class="lint-dot"></span><span>${ escapeHtml( f.message ) }</span></div>` )
        .join( "" );

    el.innerHTML = `<h3 class="lint-h">Validation — ${ summary }</h3>${ rows }`;
}

// ---- AI provider UI + dispatch -------------------------------------------

// populates the provider dropdown and restores the last selection
function initProviderUI() {
    const providerSelect = document.getElementById( "providerSelect" );
    for( const [ id, cfg ] of Object.entries( PROVIDERS ) ) {
        const option = document.createElement( "option" );
        option.value = id;
        option.textContent = cfg.label;
        providerSelect.appendChild( option );
    }

    chrome.storage.local.get( PROVIDER_PREF_KEY ).then( stored => {
        const saved = stored?.[ PROVIDER_PREF_KEY ];
        if( saved && PROVIDERS[ saved ] ) {
            providerSelect.value = saved;
        }
        onProviderChange();
    } );
}

// called when the provider changes: refresh the model list, key field, and
// persist the selection
function onProviderChange() {
    const providerId = document.getElementById( "providerSelect" ).value;
    const cfg = PROVIDERS[ providerId ];
    const modelSelect = document.getElementById( "modelSelect" );
    const keyRow = document.getElementById( "keyRow" );
    const keyLabel = document.getElementById( "keyLabel" );
    const apiKeyInput = document.getElementById( "apiKeyInput" );

    chrome.storage.local.set( { [ PROVIDER_PREF_KEY ]: providerId } );

    // rebuild the model options, restoring any stored choice
    modelSelect.innerHTML = "";
    cfg.models.forEach( model => {
        const option = document.createElement( "option" );
        option.value = model;
        option.textContent = model;
        modelSelect.appendChild( option );
    } );

    // local providers (Ollama) need no key
    keyRow.style.display = cfg.needsKey ? "block" : "none";
    keyLabel.textContent = cfg.keyLabel;
    apiKeyInput.value = "";

    chrome.storage.local.get( providerModelName( providerId ) ).then( stored => {
        const savedModel = stored?.[ providerModelName( providerId ) ];
        modelSelect.value = ( savedModel && cfg.models.includes( savedModel ) )
            ? savedModel : cfg.defaultModel;
        updateActiveConfig();
    } );

    // surface the stored key (migrating the legacy openAIKey for openai)
    if( cfg.needsKey ) {
        getProviderKey( providerId ).then( key => {
            if( key ) {
                apiKeyInput.value = key;
            }
        } );
    }
}

// saves the API key for the currently selected provider
function setKey() {
    const statusEl = document.getElementById( "setupStatus" );
    const providerId = document.getElementById( "providerSelect" ).value;
    const apiKeyInput = document.getElementById( "apiKeyInput" );

    chrome.storage.local.set( { [ providerKeyName( providerId ) ]: apiKeyInput.value } ).then( () => {
        statusEl.innerText = `${ PROVIDERS[ providerId ].label } key saved.`;
    } );
}

// builds the row of one-click prompt buttons; clicking one selects it as the
// active prompt (the "Ask AI" button then sends it)
function initQuickPrompts() {
    const container = document.getElementById( "quickPrompts" );
    const promptInput = document.getElementById( "promptInput" );
    if( ! container ) {
        return;
    }
    // seed the editable input with the first prompt so "Ask AI" works as-is
    if( promptInput ) {
        promptInput.value = QUICK_PROMPTS[ 0 ].prompt;
    }
    QUICK_PROMPTS.forEach( ( quickPrompt ) => {
        const button = document.createElement( "button" );
        button.type = "button";
        button.textContent = quickPrompt.label;
        button.title = quickPrompt.prompt;
        // copy the preset into the editable input, then submit it immediately
        button.addEventListener( "click", function() {
            if( promptInput ) {
                promptInput.value = quickPrompt.prompt;
            }
            askAI( quickPrompt.prompt );
        } );
        container.appendChild( button );
    } );
}

// shows the current provider/model under the "Ask AI" heading
function updateActiveConfig() {
    const el = document.getElementById( "activeConfig" );
    if( ! el ) {
        return;
    }
    const providerId = document.getElementById( "providerSelect" ).value;
    const model = document.getElementById( "modelSelect" ).value;
    el.textContent = ( providerId && PROVIDERS[ providerId ] )
        ? `${ PROVIDERS[ providerId ].label } - ${ model }` : "";
}

// asks the model a prompt: the given one (from a quick-prompt button) or, when
// called from the "Ask AI" button, whatever is in the editable prompt input
function askAI( prompt ) {
    const errorSpan = document.getElementById( "error" );
    errorSpan.style.color = "#c62828";
    errorSpan.innerText = "";

    if( ! lastFlowTable ) {
        errorSpan.innerText = "Open a flow definition first.";
        return;
    }

    const promptInput = document.getElementById( "promptInput" );
    const finalPrompt = ( prompt ?? promptInput?.value ?? "" ).trim();
    if( ! finalPrompt ) {
        errorSpan.innerText = "Enter a prompt, or pick one above.";
        return;
    }

    const providerId = document.getElementById( "providerSelect" ).value;
    const model = document.getElementById( "modelSelect" ).value;
    const cfg = PROVIDERS[ providerId ];

    getProviderKey( providerId ).then( apiKey => {
        if( cfg.needsKey && ! apiKey ) {
            errorSpan.innerText = `No ${ cfg.label } key set — open AI Setup.`;
            return;
        }

        sendToProvider( {
            provider: providerId,
            model,
            apiKey,
            resultData: lastFlowTable,
            prompt: finalPrompt,
        } );
    } );
}

async function sendToProvider( { provider, model, apiKey, resultData, prompt } ) {
    const spinner = document.getElementById( "spinner" );
    const responseSpan = document.getElementById( "response" );
    const errorSpan = document.getElementById( "error" );
    const label = PROVIDERS[ provider ].label;

    // reuse a recent answer (5 min) for the same provider/model/flow
    const cacheKey = JSON.stringify( { provider, model, resultData, prompt } );
    const cached = sessionStorage.getItem( cacheKey );
    if( cached ) {
        const parsed = JSON.parse( cached );
        if( Math.abs( Date.now() - parsed.cachedDate ) < 300000 ) {
            responseSpan.innerText = `${ label } (cached): ${ parsed.text }`;
            lastAiResponse = parsed.text;
            return;
        }
    }

    let request;
    try {
        request = buildProviderRequest( { provider, model, apiKey, resultData, prompt } );
    } catch( e ) {
        errorSpan.innerText = e.message;
        return;
    }

    spinner.style.display = "inline-block";
    responseSpan.innerText = `Waiting for ${ label }...`;

    try {
        const httpResponse = await fetch( request.url, {
            method: "POST",
            headers: request.headers,
            body: request.body,
        } );
        const json = await httpResponse.json();
        const { text, error } = parseProviderResponse( provider, json );

        if( error ) {
            errorSpan.innerText = `${ label }: ${ error }`;
            responseSpan.innerText = "";
        } else if( ! text ) {
            errorSpan.innerText = `${ label } returned no content.`;
            responseSpan.innerText = "";
        } else {
            responseSpan.innerText = `${ label }: ${ text }`;
            lastAiResponse = text;
            sessionStorage.setItem( cacheKey, JSON.stringify( { cachedDate: Date.now(), text } ) );
        }
    } catch( e ) {
        // Ollama is the usual culprit here (not running, or origin not allowed)
        errorSpan.innerText = provider === "ollama"
            ? `Could not reach Ollama at localhost:11434. Is it running, and is the extension allowed via OLLAMA_ORIGINS?`
            : `Request to ${ label } failed: ${ e.message }`;
        responseSpan.innerText = "";
    } finally {
        spinner.style.display = "none";
    }
}