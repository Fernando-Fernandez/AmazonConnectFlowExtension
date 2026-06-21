// Toolbar actions for the rendered diagram: zoom, print, save as SVG, and export
// the documentation as Markdown. Relies on the per-render `last*` state from
// diagramConfig.js and buildMarkdownDoc() from flowUtils.js, both loaded before
// this script in popup.html.

function zoomIn() {
    let flowSvg = document.getElementById( "theSvg" );
    let flowStyle = flowSvg.getAttribute( "style" );
    let width = flowStyle.match( /overflow: scroll; width: ([\d\.]+)%/ )[ 1 ];
    width = parseFloat( width );
    flowSvg.setAttribute( "style", `overflow: scroll; width: ${width * 1.25}%` );
}

function zoomOut() {
    let flowSvg = document.getElementById( "theSvg" );
    let flowStyle = flowSvg.getAttribute( "style" );
    let width = flowStyle.match( /overflow: scroll; width: ([\d\.]+)%/ )[ 1 ];
    width = parseFloat( width );
    flowSvg.setAttribute( "style", `overflow: scroll; width: ${width * 0.8}%` );
}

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
