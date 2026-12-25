# Spec Delta

## REMOVED Requirements

### Requirement: The session writes its own handover
**Reason**: The command is a Claude Code skill and moved to the toolkit, which owns its behaviour now.
**Migration**: Use the toolkit's `/jois-session-handover`. It saves through the same `save_handover` tool, which the mcp-server capability defines.

### Requirement: The command says what was saved and what comes next
**Reason**: The reply belongs to the skill, which moved to the toolkit.
**Migration**: The toolkit's `/jois-session-handover` gives the same reply.

### Requirement: The note is kept when the Ledger cannot be reached
**Reason**: Keeping the file is done by the skill, which moved to the toolkit.
**Migration**: The toolkit's `/jois-session-handover` keeps the file and saves it on the next try.
