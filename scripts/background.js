
const GETSESSION = "getSession";

// Register (or refresh) the dynamic DNR rule that rewrites the Origin header for
// Ollama requests. This must be a dynamic rule — static rules in rules.json cannot
// reference chrome.runtime.id, so they would match every page's XHR to localhost,
// not just requests from this extension. Dynamic rules are persisted by Chrome and
// survive restarts; calling updateDynamicRules on every startup keeps the rule
// current if the extension ID changes (e.g. after an unpacked reload).
const OLLAMA_DNR_RULE_ID = 1;
chrome.declarativeNetRequest.updateDynamicRules( {
    removeRuleIds: [ OLLAMA_DNR_RULE_ID ],
    addRules: [ {
        id: OLLAMA_DNR_RULE_ID,
        priority: 1,
        action: {
            type: "modifyHeaders",
            requestHeaders: [ {
                header: "Origin",
                operation: "set",
                value: "http://localhost:11434",
            } ],
        },
        condition: {
            urlFilter: "|http://localhost:11434/",
            resourceTypes: [ "xmlhttprequest" ],
            initiatorDomains: [ chrome.runtime.id ],
        },
    } ],
} );

// message handler to retrieve host and session id from Salesforce cookies
chrome.runtime.onMessage.addListener( ( message, sender, responseCallback ) => {
    if( message.message == GETSESSION ) {
        getHostAndSession( message, sender, responseCallback );
        return true;
    }

    return false;
});


function getHostAndSession( message, sender, responseCallback ) {
    // first, get org id from unsecure cookie
    let cookieDetails = { url: message.url };
    chrome.cookies.getAll( cookieDetails, cookies => {
        if( ! cookies ) {
            responseCallback( null );
            return;
        }

        let response = "";
        for( let i = 0; i < cookies.length; i++ ) {
            let aCookie = cookies[ i ];
            if( aCookie.name === "lily-auth-refresh-prod-iad" ) {
                continue;
            }
            response = response + `${aCookie.name}=${aCookie.value}; `;
        }

        responseCallback( response );
    });
}