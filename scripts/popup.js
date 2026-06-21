// Popup bootstrap: wires DOM events to the render/AI functions provided by the
// other scripts loaded before this one in popup.html.
// Load order: diagramConfig.js → flowUtils.js → aiPanel.js →
//             diagramActions.js → diagramRender.js → popup.js

// toolbar buttons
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

// AI panel wiring
document.getElementById( "setKey" ).addEventListener( 'click', function() { setKey(); } );
document.getElementById( "askAI" ).addEventListener( 'click', function() { askAI(); } );
document.getElementById( "openSetup" ).addEventListener( 'click', function() {
    document.getElementById( "setupStatus" ).innerText = "";
    document.getElementById( "setupDialog" ).showModal();
} );
document.getElementById( "providerSelect" ).addEventListener( 'change', function() { onProviderChange(); } );
document.getElementById( "modelSelect" ).addEventListener( 'change', function() {
    const providerId = document.getElementById( "providerSelect" ).value;
    const model = document.getElementById( "modelSelect" ).value;
    chrome.storage.local.set( { [ providerModelName( providerId ) ]: model } );
    updateActiveConfig();
    if( providerId === "ollama" ) {
        preloadOllamaModel( model );
    }
} );

initProviderUI();
initQuickPrompts();

chrome.runtime.onMessage.addListener( function( request, sender, sendResponse ) {
    if( request.flow ) {
        setFlow( request.flow, request.type );
    }
} );
