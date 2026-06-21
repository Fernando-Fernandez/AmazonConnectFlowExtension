// Diagram rendering pipeline: layout, SVG generation, definition-table view,
// and flow summary/lint display. Depends on:
//   diagramConfig.js  — rendering constants (SPACE_INCREASE_FACTOR, LANE_SPACING,
//                       HEADER_HEIGHT, …) and the mutable last* per-render state
//   flowUtils.js      — pure helpers (ACTION_TYPE_MAP, wordWrapTextIntoRows,
//                       clampToEdge, dedupePoints, getRoundedRectPath,
//                       segmentBlocked, buildConnectorList, routeOrthogonal,
//                       pickLabelPoint, countIncomingConnectors,
//                       countOutgoingConnectors, clusterColumns,
//                       computeColumnReflow, getFullDescription,
//                       getConditionSummary, summarizeActions, lintFlow,
//                       escapeHtml)
// Both are loaded before this script in popup.html so their globals are available.

// ---- Column reflow ----------------------------------------------------------

// Groups elements into vertical columns by x and widens each inter-column gap so
// the vertical connector lanes crossing it have at least MIN_LANE_WIDTH of room.
// Columns only move right (Y is never touched). Mutates each action's position.x.
function reflowColumnsForLanes( actionMap ) {
    if( typeof clusterColumns !== "function" || typeof computeColumnReflow !== "function" ) {
        return;
    }
    const values = [ ...actionMap.values() ].filter( a => a.position?.x != undefined );
    if( values.length < 2 ) {
        return;
    }

    const elements = values.map( a => ( {
        id: a.Identifier,
        x: a.position.x * SPACE_INCREASE_FACTOR,
        width: MAX_RECT_WIDTH,
    } ) );

    // Mirror the draw step's de-dup: one connector per condition/error edge, plus
    // the NextAction success edge only when no condition/error already targets it.
    const connectors = [];
    for( const a of values ) {
        for( const entry of buildConnectorList( a ) ) {
            if( actionMap.has( entry.nextAction ) ) {
                connectors.push( { src: a.Identifier, tgt: entry.nextAction } );
            }
        }
    }

    const columns = clusterColumns( elements, COLUMN_CLUSTER_TOLERANCE );
    const newLeft = computeColumnReflow( columns, connectors, MIN_LANE_WIDTH, OBSTACLE_CLEARANCE );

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

// ---- Lane geometry (render-constant-aware, not in flowUtils) ----------------

// centered offset for lane `index` of `total` lanes on one element edge
function laneOffset( index, total ) {
    return ( index - ( ( total || 1 ) - 1 ) / 2 ) * LANE_SPACING;
}

// assigns each connector two source-side and two target-side indices.
//
// srcExitIdx  — Y slot on the source right edge, sorted by target Y:
//               topmost target → top slot, bottommost → bottom slot.
// srcLaneIdx  — bend-column position in the gap (source side wins):
//               far targets bend left (early), close targets bend right.
// tgtEntryIdx — Y slot on the target left edge, sorted by source Y:
//               topmost source → top slot, bottommost → bottom slot.
// tgtLaneIdx  — bend-column position in the gap (target side wins):
//               close sources bend left (early), far sources bend right.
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
    const vertDist = c => Math.abs( cy( c.tgtRect ) - cy( c.srcRect ) );
    order( srcRight,  c => cy( c.tgtRect ), ( c, i ) => c.srcExitIdx  = i );  // exit Y  → by target Y
    order( srcRight,  c => -vertDist( c ),  ( c, i ) => c.srcLaneIdx  = i );  // bend X  → far=left, close=right
    order( srcBottom, c => cx( c.tgtRect ), ( c, i ) => c.srcLaneIdx  = i );
    order( tgtLeft,   c => cy( c.srcRect ), ( c, i ) => c.tgtEntryIdx = i );  // entry Y → by source Y
    order( tgtLeft,   c => vertDist( c ),   ( c, i ) => c.tgtLaneIdx  = i );  // bend X  → close=left, far=right
    order( tgtTop,    c => cx( c.srcRect ), ( c, i ) => c.tgtLaneIdx  = i );
}

// ---- Connector routing ------------------------------------------------------

// attempts a clean 3-segment route that bends once inside the gap between source
// and target. Returns the point array if no segment is blocked; otherwise null.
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

// routes and draws one connector with lane offsets on both the source and target
// sides. Tries a clean channel route first; falls back to the Dijkstra router.
// srcExitIdx/tgtEntryIdx control the Y slot on the source/target edge (by position).
// srcLaneIdx/tgtLaneIdx control the bend-column in the gap (by distance).
// For bottom/top connectors both roles share one index (no decoupling needed).
function drawConnector( srcRect, tgtRect, lineText, lineColor, textColor, obstacles, flowSvg, srcLaneIdx, tgtLaneIdx, srcExitIdx, tgtEntryIdx ) {
    const targetToRight = tgtRect.x >= srcRect.x2 - 20;

    let exitPoint, routeStart, channel;
    if( targetToRight ) {
        const total = srcRect.outgoingRightTotal || 1;
        const exitIdx = srcExitIdx ?? srcLaneIdx ?? 0;
        const bendIdx = srcLaneIdx ?? 0;
        const midY = ( srcRect.y + HEADER_HEIGHT + srcRect.y2 ) / 2;
        const ey = clampToEdge( midY + laneOffset( exitIdx, total ), srcRect.y + HEADER_HEIGHT + 5, srcRect.y2 - 5 );
        exitPoint = { x: srcRect.x2, y: ey };
        routeStart = { x: srcRect.x2 + OBSTACLE_CLEARANCE, y: ey };
        channel = { idx: bendIdx, total };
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
        const entryIdx = tgtEntryIdx ?? tgtLaneIdx ?? 0;
        const bendIdx  = tgtLaneIdx ?? 0;
        const midY = ( tgtRect.y + HEADER_HEIGHT + tgtRect.y2 ) / 2;
        const ny = clampToEdge( midY + laneOffset( entryIdx, total ), tgtRect.y + HEADER_HEIGHT + 5, tgtRect.y2 - 5 );
        entryPoint = { x: tgtRect.x, y: ny };
        routeEnd = { x: tgtRect.x - OBSTACLE_CLEARANCE, y: ny };
        entryChannel = { idx: bendIdx, total };
    } else {
        const total = tgtRect.incomingTopTotal || 1;
        const idx = tgtLaneIdx ?? 0;
        const midX = ( tgtRect.x + tgtRect.x2 ) / 2;
        const nx = clampToEdge( midX + laneOffset( idx, total ), tgtRect.x + 5, tgtRect.x2 - 5 );
        entryPoint = { x: nx, y: tgtRect.y };
        routeEnd = { x: nx, y: tgtRect.y - OBSTACLE_CLEARANCE };
        entryChannel = { idx, total };
    }

    // bend in the channel of whichever side has more parallel connectors, so
    // converging lines don't all stack in one mid-gap column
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

// ---- SVG element builders ---------------------------------------------------

function getNewSVG( flowName, flowDescription ) {
    let flowSvg = document.createElementNS( SVG_NAMESPACE_URI, "svg" );
    flowSvg.setAttribute( "id", "theSvg" );
    flowSvg.setAttribute( "name", flowName );
    flowSvg.setAttribute( "definition", flowDescription );
    flowSvg.setAttribute( "stroke", "darkGray" );
    flowSvg.setAttribute( "style", "overflow: scroll; width: 100%;" );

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

    flowSvg.setAttribute( "viewBox", `0 0 1000 1000` );
    return flowSvg;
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

function escapeHtml( value ) {
    return String( value ?? "" )
        .replaceAll( "&", "&amp;" )
        .replaceAll( "<", "&lt;" )
        .replaceAll( ">", "&gt;" )
        .replaceAll( '"', "&quot;" );
}

// ---- Flow summary / lint display --------------------------------------------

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

// ---- setFlow phase helpers --------------------------------------------------

// builds the ordered action map (with positions merged and idCounters assigned)
function buildActionMap( contactFlowContent ) {
    const startAction = contactFlowContent?.StartAction;
    const actionPosMap = new Map();
    for( const attr in contactFlowContent.Metadata?.ActionMetadata ) {
        actionPosMap.set( attr, contactFlowContent.Metadata.ActionMetadata[ attr ] );
    }

    let idCounter = 1;
    let firstIdentifier;
    let actionMap = new Map();
    const idCounterToIdentifierMap = new Map();

    for( const action of contactFlowContent.Actions ) {
        action.StartAction = ( action.Identifier === startAction );
        if( firstIdentifier == undefined ) {
            firstIdentifier = action.Identifier;
        }
        action.idCounter = idCounter++;
        if( action.StartAction && action.idCounter !== 1 ) {
            actionMap.get( firstIdentifier ).idCounter = action.idCounter;
            action.idCounter = 1;
        }
        const actionPos = actionPosMap.get( action.Identifier );
        actionMap.set( action.Identifier, { ...action, ...actionPos } );
        idCounterToIdentifierMap.set( action.idCounter, action.Identifier );
    }

    actionMap = new Map( [ ...actionMap.entries() ].sort( ( a, b ) => a[ 1 ].idCounter - b[ 1 ].idCounter ) );
    return { actionMap, idCounterToIdentifierMap };
}

// builds the Markdown element table string and a per-action metadata map.
// Returns { stepByStepMDTable, actionMeta } where actionMeta maps each
// action Identifier to { elementDescription, typeDescription, transitionArray }.
// No properties are written onto the action objects themselves.
function buildStepTable( actionMap, flowName, flowDescription ) {
    // Pass 1: compute display metadata for every action before building rows, so
    // type-description cross-references are available regardless of iteration order.
    const actionMeta = new Map();
    for( const [ identifier, action ] of actionMap ) {
        const elementDescription = getFullDescription( action );
        let type = ACTION_TYPE_MAP.get( action.Type ) ?? action.Type;
        type = ( action.StartAction ? "START: " : "" ) + type;
        // non-GUID identifiers are human-readable names; prefix them so the diagram
        // header and cross-reference labels carry the meaningful name
        const typeDescription = identifier.match( /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/ )
            ? type : identifier + ": " + type;
        const rawTransitions = [];
        if( action.Transitions?.Conditions ) rawTransitions.push( ...action.Transitions.Conditions );
        if( action.Transitions?.Errors ) rawTransitions.push( ...action.Transitions.Errors );
        const transitionArray = rawTransitions.map( v => {
            if( v.ErrorType ) {
                return { Text: v.ErrorType, NextAction: v.NextAction, ErrorType: v.ErrorType, Type: "Error" };
            }
            const condition = `${ v.Condition?.Operator } ${ v.Condition?.Operands }`;
            return { Text: condition, NextAction: v.NextAction, Condition: condition, Type: "Condition" };
        } );
        actionMeta.set( identifier, { elementDescription, typeDescription, transitionArray } );
    }

    // Pass 2: build the Markdown table rows using the now-complete metadata map
    let stepByStepMDTable = `${ flowName }\nDescription: ${ flowDescription }\n\n`
        + '|Element id|Type|Parameters|Success element id|Condition|Condition element id|\n'
        + '|-|-|-|-|-|-|\n';

    for( const [ identifier, action ] of actionMap ) {
        const { elementDescription, transitionArray } = actionMeta.get( identifier );
        const id = action.Identifier;
        const nextId = action.Transitions?.NextAction ?? "";
        // row's own Type column: base label without the identifier prefix
        let type = ACTION_TYPE_MAP.get( action.Type ) ?? action.Type;
        type = ( action.StartAction ? "START: " : "" ) + type;
        const escapedDesc = elementDescription.replaceAll( "|", '/' );
        let elementRowPrefix = `|${ id }|${ type }|${ escapedDesc }|${ nextId }|`;

        transitionArray.forEach( v => {
            const innerNextId = v.NextAction ?? "";
            const suffix = actionMeta.get( innerNextId )?.typeDescription
                ? ` (${ actionMeta.get( innerNextId ).typeDescription })` : '';
            stepByStepMDTable += elementRowPrefix + `${ v.Text }|${ innerNextId }${ suffix }|\n`;
            elementRowPrefix = '|||||';
        } );

        if( transitionArray.length <= 0 ) {
            stepByStepMDTable += elementRowPrefix + `||\n`;
        }
    }

    // replace GUIDs with compact idCounters
    for( const [ identifier, action ] of actionMap ) {
        stepByStepMDTable = stepByStepMDTable.replaceAll( identifier, action.idCounter );
    }

    return { stepByStepMDTable, actionMeta };
}

// renders the HTML definition table (Flow Definition view)
function renderDefinitionTable( flowDivElement, stepByStepMDTable, idCounterToIdentifierMap, actionMap, actionMeta ) {
    let flowTableContainer = document.getElementById( "flowTableContainer" );
    if( flowTableContainer ) {
        flowTableContainer.remove();
    }
    flowTableContainer = document.createElement( "DIV" );
    flowTableContainer.setAttribute( "id", "flowTableContainer" );

    const addAnchorFunction = ( entireMatch, capturedStr ) =>
        `<tr><td><a id="${ capturedStr }" >${ capturedStr }</a></td>`;

    const addLinkFunction = ( entireMatch, capturedStr ) => {
        const content = entireMatch.replaceAll( /<\/?td>/gi, '' );
        const testDigits = parseInt( capturedStr );
        if( ! testDigits ) {
            return entireMatch;
        }
        const identifier = idCounterToIdentifierMap.get( testDigits );
        const suffix = actionMeta?.get( identifier )?.typeDescription
            ? ` (${ actionMeta.get( identifier ).typeDescription })` : '';
        return `</td><td><a href="#${ testDigits }" >${ content }${ suffix }</a></td>`;
    };

    const table = '<br /><table id="flowTable"><thead>' + stepByStepMDTable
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
    flowDivElement.appendChild( flowTableContainer );

    document.getElementById( "response" ).innerText = '';
    document.getElementById( "error" ).innerText = '';
}

// draws rectangles for each positioned element and returns the bounding box
function renderElements( flowSvg, actionMap, incomingCounts, outgoingCounts, actionMeta ) {
    let minX = 9999999, minY = 9999999, maxX = 0, maxY = 0;

    for( const [ identifier, action ] of actionMap ) {
        if( action.position?.x == undefined ) {
            continue;
        }

        const meta = actionMeta.get( identifier );
        let description = meta?.elementDescription ?? '';
        const conditionSummary = getConditionSummary( action );
        if( conditionSummary ) {
            description += ' | ' + conditionSummary;
        }
        const type = meta?.typeDescription ?? '';
        const x = action.position.x * SPACE_INCREASE_FACTOR;
        const y = action.position.y * SPACE_INCREASE_FACTOR;

        maxX = Math.max( x, maxX );
        maxY = Math.max( y, maxY );
        minX = Math.min( x, minX );
        minY = Math.min( y, minY );

        const headerRect = getNewRoundedRect( x, y, HEADER_HEIGHT,
            { tl: ELEMENT_CORNER_RADIUS, tr: ELEMENT_CORNER_RADIUS, br: 0, bl: 0 }, "headerRect" );
        headerRect.setAttribute( "identifier", action.Identifier );

        const headerText = getNewText( x, y );
        headerText.textContent = type;
        const headerTextLength = Math.min( type.length * HEADER_FONT_WIDTH, MAX_RECT_WIDTH - 20 );
        headerText.setAttribute( "textLength", headerTextLength );
        headerText.setAttribute( "lengthAdjust", "spacingAndGlyphs" );

        const descriptionRectY = y + HEADER_HEIGHT;
        const text = getNewText( x, descriptionRectY );

        let textRows = 0;
        if( description ) {
            const rows = wordWrapTextIntoRows( description, WORD_WRAP_LIMIT );
            textRows = rows.length;
            for( let i = 0; i < rows.length; i++ ) {
                const textRowY = i * FONT_HEIGHT + descriptionRectY + 15;
                text.appendChild( getNewTspan( x + 10, textRowY, rows[ i ] ) );
            }
        }

        let rectHeight = Math.max( textRows * FONT_HEIGHT + 7, 20 );
        const incoming = incomingCounts.get( action.Identifier ) || 0;
        const outgoing = outgoingCounts.get( action.Identifier ) || 0;
        const lanes = Math.max( incoming, outgoing );
        const lanesHeight = LANE_EDGE_PAD + lanes * LANE_SPACING;
        rectHeight = Math.max( rectHeight, Math.min( lanesHeight, MAX_BODY_HEIGHT ) );

        const rect = getNewRoundedRect( x, descriptionRectY, rectHeight,
            { tl: 0, tr: 0, br: ELEMENT_CORNER_RADIUS, bl: ELEMENT_CORNER_RADIUS }, "rect" );
        rect.setAttribute( "identifier", action.Identifier );

        action.rectangle = {
            x, y,
            width: MAX_RECT_WIDTH,
            height: rectHeight + HEADER_HEIGHT,
            x2: x + MAX_RECT_WIDTH,
            y2: y + rectHeight + HEADER_HEIGHT,
        };

        maxY = Math.max( descriptionRectY + rectHeight + 10, maxY );

        const g = document.createElementNS( SVG_NAMESPACE_URI, "g" );
        g.setAttribute( "identifier", action.Identifier );
        g.appendChild( headerRect );
        g.appendChild( headerText );
        g.appendChild( rect );
        if( description ) {
            g.appendChild( text );
        }
        flowSvg.appendChild( g );
    }

    return { minX, minY, maxX, maxY };
}

// collects the full connector list (with per-side lane counts) using
// buildConnectorList for de-dup, then tallies each side's total so lanes center
function collectConnectors( actionMap ) {
    const connectors = [];
    for( const [ , action ] of actionMap ) {
        const srcRect = action.rectangle;
        if( ! srcRect ) {
            continue;
        }
        for( const entry of buildConnectorList( action ) ) {
            const tgtRect = actionMap.get( entry.nextAction )?.rectangle;
            if( ! tgtRect ) {
                continue;
            }
            connectors.push( { srcRect, tgtRect, text: entry.text, isSuccess: entry.isSuccess, type: entry.type } );
        }
    }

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

    const obstacles = [ ...actionMap.values() ]
        .map( a => a.rectangle )
        .filter( r => r && r.x != undefined );

    return { connectors, obstacles };
}

// ---- Main entry point -------------------------------------------------------

function setFlow( flowDefinition, displayType ) {
    const contactFlowContent = flowDefinition.contactFlowContent;

    // Phase 1: build the action map and reflow columns
    const { actionMap, idCounterToIdentifierMap } = buildActionMap( contactFlowContent );
    reflowColumnsForLanes( actionMap );

    // clear any previous SVG
    const previousSvg = document.getElementById( "theSvg" );
    if( previousSvg ) {
        previousSvg.remove();
    }

    let flowName = flowDefinition.name ?? flowDefinition.ContactFlowModuleName;
    flowName = flowDefinition.ContactFlowModuleContent
        ? 'Module:  ' + flowName
        : 'Contact flow:  ' + flowName;
    const flowDescription = flowDefinition.description ?? flowDefinition.ContactFlowModuleDescription;

    const flowDivElement = document.getElementById( "flow" );
    const flowButtonBar = document.getElementById( "flowButtonBar" );
    const defTop = document.getElementById( "defTop" );
    let flowSvg = document.getElementById( "theSvg" );
    const flowTableContainer = document.getElementById( "flowTableContainer" );

    // show/hide the right panels for the requested view
    if( displayType === "Flow Definition" ) {
        if( flowButtonBar ) flowButtonBar.style.display = "none";
        if( flowSvg ) flowSvg.style.display = "none";
        if( defTop ) defTop.style.display = "grid";
        renderFlowSummary( flowName, flowDescription, contactFlowContent.Actions );
        renderFlowLint( contactFlowContent );
    } else {
        flowButtonBar.style.display = "flex";
        if( defTop ) defTop.style.display = "none";
        flowSvg = getNewSVG( flowName, flowDescription );
        if( flowTableContainer ) flowTableContainer.style.display = "none";
        flowDivElement.appendChild( flowSvg );
    }

    // Phase 2: build the Markdown element table and per-action display metadata
    const { stepByStepMDTable, actionMeta } = buildStepTable( actionMap, flowName, flowDescription );

    // persist per-render state (used by Markdown export and the AI panel)
    lastContactFlowContent = contactFlowContent;
    lastFlowName = flowName;
    lastFlowDescription = flowDescription;
    lastFlowTable = stepByStepMDTable;

    const flowKey = `${ contactFlowContent?.StartAction ?? '' }|${ flowName ?? '' }`;
    if( flowKey !== lastFlowKey ) {
        lastSvgMarkup = '';
        lastAiResponse = '';
        lastFlowKey = flowKey;
    }

    // Phase 3a: definition view — render HTML table and return
    if( displayType === "Flow Definition" ) {
        renderDefinitionTable( flowDivElement, stepByStepMDTable, idCounterToIdentifierMap, actionMap, actionMeta );
        return;
    }

    // Phase 3b: diagram view — draw elements, route connectors, draw arrows
    const actionArray = contactFlowContent.Actions;
    const incomingCounts = countIncomingConnectors( actionArray );
    const outgoingCounts = countOutgoingConnectors( actionArray );

    const { minX, minY, maxX, maxY } = renderElements( flowSvg, actionMap, incomingCounts, outgoingCounts, actionMeta );

    flowSvg.setAttribute( "viewBox",
        `${ minX - 10 } ${ minY - 50 } ${ maxX + MAX_RECT_WIDTH - minX + 20 } ${ maxY - minY + 70 }` );

    const middleTitleX = minX + ( maxX + MAX_RECT_WIDTH - minX ) / 2;
    const title = getNewText( middleTitleX, minY - 40 );
    title.textContent = flowName;
    title.setAttribute( "class", "title" );
    title.setAttribute( "style", "text-anchor: middle;" );
    flowSvg.appendChild( title );

    if( flowDescription ) {
        const desc = getNewText( middleTitleX, minY - 20 );
        desc.textContent = flowDescription;
        desc.setAttribute( "class", "smallText" );
        desc.setAttribute( "style", "text-anchor: middle; stroke: dimgray;" );
        flowSvg.appendChild( desc );
    }

    const { connectors, obstacles } = collectConnectors( actionMap );
    assignLanesByPosition( connectors );

    for( const c of connectors ) {
        const lineColor = c.isSuccess ? SUCCESS_LINE_COLOR
            : ( c.type === "Error" ? ERROR_LINE_COLOR : NORMAL_LINE_COLOR );
        const textColor = c.isSuccess ? SUCCESS_TEXT_COLOR
            : ( c.type === "Error" ? ERROR_TEXT_COLOR : NORMAL_TEXT_COLOR );
        drawConnector( c.srcRect, c.tgtRect, c.text, lineColor, textColor, obstacles, flowSvg, c.srcLaneIdx, c.tgtLaneIdx, c.srcExitIdx, c.tgtEntryIdx );
    }

    if( flowSvg ) {
        flowSvg.setAttribute( "xmlns", SVG_NAMESPACE_URI );
        lastSvgMarkup = flowSvg.outerHTML;
    }
}
