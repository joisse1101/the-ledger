import asyncio

from app import checkpoint_loop


def test_due_after_the_interval():
    hour = 3600
    assert not checkpoint_loop.is_due(0, hour - 1, 1)
    assert checkpoint_loop.is_due(0, hour, 1)
    assert not checkpoint_loop.is_due(0, hour, 2)
    assert checkpoint_loop.is_due(0, 2 * hour, 2)


def test_the_loop_runs_when_due_and_survives_a_failing_run():
    times = iter([0, 3600, 3601, 7300, 7301])
    runs = []

    def run():
        runs.append(1)
        raise RuntimeError("boom")

    async def go():
        task = asyncio.create_task(checkpoint_loop.checkpoint_loop(
            tick=0, clock=lambda: next(times), interval_hours=lambda: 1, run=run,
        ))
        for _ in range(50):
            await asyncio.sleep(0.01)
            if len(runs) >= 2:
                break
        task.cancel()

    asyncio.run(go())
    assert len(runs) == 2
