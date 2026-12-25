# Decisions

- take-it-away: How a row counts an issue linked after the last check | leave it out, count it as not checked | count it as not checked | the design files do not show the case, and the counts must add up to the number of issues
- take-it-away: Where the state of a check lives | in the view, in the row | in the row | nothing outside the row reads it
- run: Where the state of a row's check lives | in the row, shared with the trail | shared with the trail | linked-issues-trail keeps it per follow-up, and one follow-up should not say two things on two pages
