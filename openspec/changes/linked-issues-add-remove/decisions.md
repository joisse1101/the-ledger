# Decisions

- take-it-away: Where pasted text is read | in the page, on the server | on the server only | one set of rules, and the server must check a link anyway
- take-it-away: A number for a project on a self-hosted server without `gitlab` in its name | guess GitLab, refuse | refuse and ask for the full link | the design file recognises GitLab by that name or by `/-/`, and a wrong guess would contact the wrong server
- take-it-away: A link that starts with http | refuse, accept | accept, shown as https | the design file accepts it
- take-it-away: What one refused entry does to the others | refuse all, add the valid ones | add the valid ones | the design file keeps only the refused text in the field
- take-it-away: What one refused link does when a flag is saved | save the rest, refuse the request | refuse the request | the dialog has checked the links, so a bad one is a fault, and nothing may be saved half
- take-it-away: How Remove is stored | delete the row, mark it removed | mark it removed | Undo must bring back the last known status and the place in the list
- take-it-away: Do adding and removing show in the follow-up's history | yes, no | no | the history says where the work went, and the design files show no such step
- take-it-away: Limits | none, some | 50 issues per follow-up and 4,000 characters per request | one check asks for every issue, so its length needs a bound
