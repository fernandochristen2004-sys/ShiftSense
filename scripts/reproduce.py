"""Check that ShiftSense gives the same answer every time for the same input.

For each synthetic restaurant (fixed seed), it builds the week and repairs a
call-out twice in deterministic mode, then compares fingerprints (a SHA-256 of
every assignment). Every result is also checked by the independent validator.

Run from the project root (no database needed):
    python -m scripts.reproduce
    python -m scripts.reproduce --sizes 25 40 --seeds 3

Exits with 1 if any run differs or fails validation, so CI can use it.
"""

import argparse
import hashlib
import json
import sys

from optimizer import engine
from optimizer.synthetic_data import (
    apply_callout,
    generate_restaurant_scenario,
    pick_callout,
)


def fingerprint(assignments) -> str:
    """A short, order-independent hash of who works which shift in which role."""
    rows = sorted(
        (str(shift_id), role, str(employee_id))
        for shift_id, roles in (assignments or {}).items()
        for role, employee_ids in roles.items()
        for employee_id in employee_ids
    )
    return hashlib.sha256(json.dumps(rows).encode()).hexdigest()[:12]


def run(size: int, seed: int) -> tuple[str, str, list[str]]:
    """One build and one call-out repair, deterministic. Returns their fingerprints."""
    scenario = generate_restaurant_scenario(size, seed=seed)
    shifts = list(scenario.shifts)
    built = engine.generate(
        employees=list(scenario.employees),
        shifts=shifts,
        policy=scenario.policy,
        deterministic=True,
    )
    problems = [f"build: {error}" for error in built.validation_errors or []]
    if built.assignments is None:
        return fingerprint(None), "-", problems + ["build: no schedule"]

    shift_id, employee_id = pick_callout(built.assignments, seed=seed)
    shift = next(s for s in shifts if s.id == shift_id)
    repaired = engine.repair(
        employees=apply_callout(scenario.employees, employee_id, shift),
        shifts=shifts,
        policy=scenario.policy,
        original_schedule=built.assignments,
        deterministic=True,
    )
    problems += [f"repair: {error}" for error in repaired.validation_errors or []]
    return fingerprint(built.assignments), fingerprint(repaired.assignments), problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sizes", type=int, nargs="+", default=[18, 25])
    parser.add_argument("--seeds", type=int, default=2, help="seeds per size, from 1")
    args = parser.parse_args(argv)

    print(f"{'staff':>5}  {'seed':>4}  {'build':<12}  {'repair':<12}  result")
    failed = False
    for size in args.sizes:
        for seed in range(1, args.seeds + 1):
            first = run(size, seed)
            second = run(size, seed)
            same = first[:2] == second[:2]
            problems = first[2] + second[2]
            ok = same and not problems
            failed |= not ok
            result = (
                "same both runs, valid"
                if ok
                else ("DIFFERENT" if not same else "INVALID")
            )
            print(f"{size:>5}  {seed:>4}  {first[0]:<12}  {first[1]:<12}  {result}")
            for problem in problems:
                print(f"        {problem}")

    print(
        "\nAll runs reproducible."
        if not failed
        else "\nSome runs were not reproducible."
    )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
