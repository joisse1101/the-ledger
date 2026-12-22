# Spec Delta

## REMOVED Requirements

### Requirement: Ledger terminal sessions are not children by mistake
**Reason**: Terminal sessions and the Open in terminal focus action are removed; nothing reads the terminal link.
**Migration**: The lineage hook still records parent links. Its terminals file argument is dropped.

### Requirement: The hook records the terminal link
**Reason**: Terminal sessions and the Open in terminal focus action are removed; nothing reads the terminal link.
**Migration**: The lineage hook still records parent links. Its terminals file argument is dropped.
