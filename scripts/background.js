
const GETSESSION = "getSession";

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