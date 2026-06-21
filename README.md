# AmazonConnectFlowExtension

This extension provides a diagram of the connect flow/module with pertinent information and allows printing and saving the diagram.

The extension runs on the browser and first checks whether an Amazon AWS Connect page is open.

If so, then obtains the session id from the respective cookie. 
It uses the session id to call AWS API and get the flow metadata/definition.

Two purple buttons appear at the top-left of the main header area: "View Flow" and "View Flow Definition."

"View Flow" opens a clean, full-screen, vector schematic diagram of the contact flow layout, complete with zoom options and action buttons such as Print, Save, and Export Markdown.

"View Flow Definition." opens a panel summarizing the data architecture of the flow. It lists number of branches and block types, detailing contact attributes and hardcoded configuration paths.

An integrated "ASK AI" widget appears in the side panel. The AI Setup button allows the user to configure a local provider (Ollama) and a local model (gemma4-latest) or choose one of the AI providers (OpenAI, Anthropic, Google) with your own API key that will be stored locally.

The "Download Markdown" button on the lower-left panel allows users to name and save the flow documentation locally which will include the metadata documentation, tabular mappings of parameters, block attributes, and raw SVG vector diagram.