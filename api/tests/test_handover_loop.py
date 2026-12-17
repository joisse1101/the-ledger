import asyncio

from app import handover_loop


def test_the_loop_runs_each_tick_and_survives_a_failing_run():
    runs = []

    def run():
        runs.append(1)
        raise RuntimeError("boom")

    async def go():
        task = asyncio.create_task(handover_loop.handover_loop(tick=0, run=run))
        for _ in range(50):
            await asyncio.sleep(0.01)
            if len(runs) >= 2:
                break
        task.cancel()

    asyncio.run(go())
    assert len(runs) >= 2
