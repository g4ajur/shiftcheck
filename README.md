# shiftcheck

Late-login and no-show checks for delivery and driver fleets.

Fleet operators get two exports every day: the shift schedule and the login times. Turning them into "who was late, by how much, and what penalty applies" usually happens by hand in a spreadsheet. shiftcheck does it in one command or one function call, with the rules written down in code instead of in someone's head.

- Grace periods, flat or tiered penalties, no-show thresholds and monthly caps
- Summaries by rider, zone, date, month or weekday, plus a repeat-offender list
- A CLI for CSV exports and a typed library for dashboards
- No dependencies, runs on Node 18+

## CLI

```bash
npx shiftcheck shifts.csv --grace 30 --penalty 50
```

The CSV needs `rider_id`, `shift_start` and `login_at` columns (an empty `login_at` means the rider never logged in). A `zone` column is optional. Other column names can be mapped with `--rider`, `--start`, `--login` and `--zone`.

```text
$ shiftcheck examples/sample-shifts.csv --grace 30 --tiers "1:25,60:50" --top 3
112 shifts checked
9 late, 0 no-shows, total penalty 350

rider           shifts  late  no-show  late %  median   penalty
R012                 7     2        0     29%    82.5        75
R001                10     2        0     20%      89        75
R004                 8     1        0     13%     130        50
```

| Option | Meaning |
| --- | --- |
| `--grace <min>` | Minutes after shift start that still count as on time (default 0) |
| `--penalty <amount>` | Flat penalty per late login |
| `--tiers "1:25,30:50,60:100"` | Tiered penalty: from minutes late : amount |
| `--no-show-after <min>` | A login this late or later counts as a no-show |
| `--no-show-penalty <amount>` | Penalty for a no-show (default: the highest late penalty) |
| `--monthly-cap <amount>` | Most a rider can be charged in one calendar month |
| `--by rider\|zone\|date\|month\|weekday` | How to group the summary (default rider) |
| `--top <n>` | Show only the first n groups |
| `--out checked.csv` | Write every checked shift with its status and penalty |
| `--json` | Print JSON instead of a table |

`examples/sample-shifts.csv` is made-up data for trying the tool.

## Library

```ts
import { checkShifts, summarize, repeatOffenders } from 'shiftcheck';

const checked = checkShifts(
  [
    { riderId: 'R1', zone: 'Marina', shiftStart: '2026-12-11 19:00', loginAt: '2026-12-11 19:42' },
    { riderId: 'R2', zone: 'Deira', shiftStart: '2026-12-11 19:00', loginAt: null },
  ],
  {
    graceMinutes: 30,
    latePenalty: [
      { fromMinutes: 1, amount: 25 },
      { fromMinutes: 60, amount: 50 },
    ],
    noShowAfterMinutes: 240,
    noShowPenalty: 100,
    monthlyCap: 300,
  },
);
// [{ ..., minutesLate: 42, status: 'late', penalty: 25 }, { ..., minutesLate: null, status: 'no-show', penalty: 100 }]

summarize(checked, 'zone');  // late rate, median minutes late and total penalty per zone
repeatOffenders(checked, 3); // riders late or absent 3 or more times
```

### Rules

- `minutesLate` is login time minus shift start; early logins are negative.
- A shift is **late** when `minutesLate` is above `graceMinutes`.
- A shift is a **no-show** when there is no login, or when `minutesLate` reaches `noShowAfterMinutes`.
- Tiered penalties use the highest tier reached.
- `monthlyCap` is applied in row order, per rider and calendar month, and capped rows are flagged with `capped: true`.
- Rows with unreadable times are marked `invalid` and left out of summaries.

Times like `2026-12-11 19:30` are read as wall-clock times in one shared time zone, which is how fleet exports are usually written. ISO strings with an offset work too.

## Development

```bash
npm install
npm test
npm run build
```

Ideas and pull requests are welcome, especially importers for other fleet platforms' export formats.

## License

MIT
