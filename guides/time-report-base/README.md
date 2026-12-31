# Monthly hours and amounts from TaskNotes, with only a Base

If you track time with [TaskNotes](https://community.obsidian.md/plugins/tasknotes), every session is saved in the `timeEntries` property of the task. A Base can add those up, and this file does it for you. You don't need any other plugin.

You get:

- hours this month for each project, with the number of sessions and the average session
- the amount to bill, if the project has a rate
- tracked time next to your estimate, for tasks that have one

![Hours this month by project](this-month.png)

## Set it up

1. Make a new note anywhere, paste the text below into it, and save it as `Time report.base`. Or download [Time report.base](Time%20report.base) into your vault.
2. Open it. **This month by project** is the first view.
3. To see amounts, add `rate` to the note of each project, for example `rate: 85`. The project has to be a link to that note.

```yaml
filters:
  and:
    - '!note.timeEntries.isEmpty()'
formulas:
  project: if(note.projects, note.projects[0], "No project")
  minutes: note.timeEntries.filter(value.endTime && date(value.startTime).format("YYYY-MM") == now().format("YYYY-MM")).map((number(date(value.endTime)) - number(date(value.startTime))) / 60000)
  sessions: formula.minutes.length
  hours: (formula.minutes.reduce(acc + value, 0) / 60).round(2)
  average: if(formula.sessions, (formula.minutes.reduce(acc + value, 0) / formula.sessions).round(), 0)
  rate: if(note.projects, note.projects[0].asFile().properties.rate)
  amount: if(formula.rate, (formula.hours * formula.rate).round(2))
  tracked: note.timeEntries.filter(value.endTime).map((number(date(value.endTime)) - number(date(value.startTime))) / 60000).reduce(acc + value, 0).round()
  difference: formula.tracked - note.timeEstimate
properties:
  formula.project:
    displayName: Project
  formula.sessions:
    displayName: Sessions
  formula.average:
    displayName: Average (min)
  formula.hours:
    displayName: Hours
  formula.amount:
    displayName: Amount
  note.timeEstimate:
    displayName: Estimate (min)
  formula.tracked:
    displayName: Tracked (min)
  formula.difference:
    displayName: Over estimate (min)
views:
  - type: table
    name: This month by project
    filters:
      and:
        - formula.sessions > 0
    groupBy:
      property: formula.project
      direction: ASC
    order:
      - file.name
      - formula.sessions
      - formula.average
      - formula.hours
      - formula.amount
    summaries:
      formula.sessions: Sum
      formula.hours: Sum
      formula.amount: Sum
  - type: table
    name: Estimate and tracked
    filters:
      and:
        - note.timeEstimate > 0
    order:
      - file.name
      - note.timeEstimate
      - formula.tracked
      - formula.difference
```

## Change it

- **Last month:** in `minutes`, replace `now()` with `(now() - (now().day + "d"))`, which is the last day of the month before.
- **All time:** in `minutes`, remove everything from ` && date(` up to `format("YYYY-MM")`, so that only `value.endTime` is left inside `filter(...)`.
- **One context only:** add `- note.contexts.contains("client-work")` under the first `and:`.

## What it can't do

- A task in two projects counts for the first one only.
- Time on a subtask counts for the project task right above it, not for the project above that.
- A session that runs past midnight on the last day of the month counts in the month it started.
- Running timers are left out until you stop them.
- It adds up hours. It doesn't make a document you can send to a client.

For the subtask totals and the client document I made a plugin, [Client Timesheets](https://community.obsidian.md/plugins/client-timesheets). The reports in it are free. Clean PDF and Excel timesheets will be a paid upgrade. If the Base is all you need, you don't need the plugin.

Built with the help of AI. The totals were checked against the time entries of a test vault in Obsidian 1.16. If yours look wrong, [open an issue](https://github.com/Mrgoldmass/client-timesheets/issues) and say what you expected.
