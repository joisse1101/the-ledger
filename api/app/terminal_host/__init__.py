"""The portal terminal session host: one process that owns every portal `claude` session.

A standalone entry point (`python -m app.terminal_host`), kept apart from the backend so sessions
outlive backend restarts. It is not a layer of the app and is not imported by it.
"""
