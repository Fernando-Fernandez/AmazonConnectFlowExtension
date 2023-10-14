# AmazonConnectFlowExtension

This extension provides a diagram of the connect flow/module with pertinent information and allows printing and saving the diagram.

The extension runs on the browser and first checks whether an Amazon AWS Connect page is open.

If so, then obtains the session id from the respective cookie. 
It uses the session id to call AWS API and get the flow metadata/definition.

Then it creates a diagram and loads it in a page. 

The extension can be found in Chrome Web Store at:  TBD
