# Spec Delta

## ADDED Requirements

### Requirement: Scratch run is retained with each preserved session
The durable store SHALL record, for every session it holds, the scratch run the session ran in
(empty when it did not run in one) and the project that scratch folder belongs to, so a session
keeps its scratch and project attribution after its transcript file is pruned from disk. What counts
as a scratch run is set by the configured scratch folders (see the dashboard-settings capability).

#### Scenario: Pruned scratch session keeps its attribution
- **WHEN** a session that ran in `C:/repos/eval/.scratch/smoke` has been pruned from disk and only
  its durable-store row remains
- **THEN** reads still count it under the scratch run `smoke` and the project `eval`

#### Scenario: Store from before scratch tracking still opens
- **WHEN** the app starts against a durable store created before scratch runs were recorded
- **THEN** it opens without losing any row, and every existing row starts with no scratch run until
  it is reconciled

### Requirement: Preserved rows follow the configured scratch folders
Whenever the scratch-folder list is saved, and at every start, every durable-store row SHALL be
reconciled with the current list from its recorded working directory, whether or not its transcript
file still exists. A row in a listed folder SHALL gain its scratch run and parent repo's project; a
row whose scratch folder is no longer listed SHALL lose its scratch run and take its run's name as
its project. Reconciling again with an unchanged list SHALL change nothing.

#### Scenario: Pruned row gains a scratch run when its folder is added
- **WHEN** `.scratch` is added and the durable store holds a pruned session recorded in
  `C:/repos/eval/.scratch/smoke` with project `smoke` and no scratch run
- **THEN** the row is updated to scratch run `smoke` and project `eval`

#### Scenario: Pruned row loses its scratch run when its folder is removed
- **WHEN** `.scratch` is removed and the durable store holds a pruned session recorded in
  `C:/repos/eval/.scratch/smoke` with scratch run `smoke` and project `eval`
- **THEN** the row is updated to no scratch run and project `smoke`

#### Scenario: Worktree rows are left alone
- **WHEN** the scratch-folder list is saved and the durable store holds a session recorded in
  `C:/repos/eval/.trees/run-1/.scratch/case-a` with worktree `run-1`
- **THEN** the row keeps worktree `run-1`, project `eval` and no scratch run

#### Scenario: Reconciling is idempotent
- **WHEN** rows are reconciled twice with the same scratch-folder list
- **THEN** the second pass changes nothing
