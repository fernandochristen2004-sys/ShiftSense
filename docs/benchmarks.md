# Benchmarks

Generation and call-out repair on synthetic restaurants
(`python -m scripts.benchmark`, 5 seeds per size).

- **Date:** 5 December 2026
- **Machine:** HP Laptop 14-ep0xxx, Intel Core i7-1355U (13th Gen), 16 GB RAM, Windows 11
- **Python:** 3.12.10

## Results

```
staff seed  load | generate     time short | repair       time short changes | check
------------------------------------------------------------------------------------
   18    0  0.87 | OPTIMAL     0.47s     8 | INFEASIBLE  0.02s     -       - | ok
   18    1  0.93 | OPTIMAL     0.20s     9 | OPTIMAL     0.14s    10       2 | ok
   18    2  0.90 | OPTIMAL     0.41s     4 | OPTIMAL     0.28s     4       4 | ok
   18    3  0.90 | OPTIMAL     0.29s     3 | OPTIMAL     0.24s     4       1 | ok
   18    4  0.89 | OPTIMAL     0.45s     4 | OPTIMAL     0.23s     5       1 | ok
   25    0  0.67 | OPTIMAL     0.60s     0 | OPTIMAL     0.30s     0       2 | ok
   25    1  0.73 | OPTIMAL     0.41s     2 | OPTIMAL     0.29s     2       4 | ok
   25    2  0.75 | OPTIMAL     0.75s     1 | OPTIMAL     0.30s     2       1 | ok
   25    3  0.67 | OPTIMAL     0.40s     3 | OPTIMAL     0.31s     3       2 | ok
   25    4  0.72 | OPTIMAL     0.98s     2 | OPTIMAL     0.34s     2       2 | ok
   40    0  0.76 | OPTIMAL     1.33s     4 | OPTIMAL     0.49s     4       4 | ok
   40    1  0.80 | OPTIMAL     2.59s     6 | OPTIMAL     0.39s     6       2 | ok
   40    2  0.86 | OPTIMAL     3.17s     6 | OPTIMAL     0.37s     7       1 | ok
   40    3  0.84 | OPTIMAL     1.49s     7 | OPTIMAL     0.40s     7       2 | ok
   40    4  0.83 | FEASIBLE    4.43s     6 | OPTIMAL     0.38s     7       1 | ok
```

| Staff | Generated | Repaired | Generate median / max | Repair median / max |
|------:|:---------:|:--------:|----------------------:|--------------------:|
|    18 |    5/5    |   4/5    |       0.41 s / 0.47 s |     0.23 s / 0.28 s |
|    25 |    5/5    |   5/5    |       0.60 s / 0.98 s |     0.30 s / 0.34 s |
|    40 |    5/5    |   5/5    |       2.59 s / 4.43 s |     0.39 s / 0.49 s |

## Observations

- Every returned schedule passed independent validation.
- Call-out repairs finished in under 0.5 s and changed 1 to 4 assignments
  (2 in a typical run).
- One 40-staff run returned FEASIBLE: a later optimization stage hit its
  time budget, and the last valid schedule was kept.
- At 18 staff, 1 of 5 call-outs made a hard staffing minimum impossible,
  so repair returned INFEASIBLE. The app then leaves the spot open and
  explains, per person, why no one could cover it.
- Timings depend on hardware. Results use synthetic data (see
  `docs/limitations.md`).
