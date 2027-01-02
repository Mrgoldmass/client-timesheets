# Client Timesheets

You already track your time in your notes. This plugin shows where it went and turns it into a timesheet you can send to a client.

It reads time tracked with:

- [TaskNotes](https://community.obsidian.md/plugins/tasknotes) (the `timeEntries` property, including renamed properties)
- [Super Simple Time Tracker](https://community.obsidian.md/plugins/simple-time-tracker)
- [Timekeep](https://community.obsidian.md/plugins/timekeep)
- [dotpm](https://community.obsidian.md/plugins/project-manager), also known as Project Manager (the hours you log on a task)

Your notes are only read, never changed.

![Time report beside a daily note](images/report.png)

## Install

Open the [plugin's page in the Obsidian directory](https://community.obsidian.md/plugins/client-timesheets) and choose **Add to Obsidian**, or search for "Client Timesheets" under **Settings → Community plugins → Browse**.

A new plugin can take a while to show up in the app. Until then, or if you prefer to install it by hand:

1. [Download this repository as a ZIP](https://github.com/Mrgoldmass/client-timesheets/archive/refs/heads/main.zip) and unpack it. Inside the `install` folder is a folder named `client-timesheets`.
2. In your vault, open the hidden `.obsidian` folder, then `plugins`. If there is no `plugins` folder, make one.
3. Copy the `client-timesheets` folder into it.
4. Restart Obsidian, open **Settings → Community plugins**, and turn on **Client Timesheets**. If community plugins are off, turn them on first.

It needs Obsidian 1.7.7 or later. Then run **Open time report** from the command palette.

## What you can do

- **Time report:** total time by client, project, project with its subtasks, task, context, day, tag or tracker, for any period. Run **Open time report**.
- **Time in your daily note:** a `tracked-time` block that stays up to date.
- **CSV and Markdown:** save the raw entries as CSV, or copy the report as a table.
- **Client timesheet:** a clean PDF with hours, rates, tax and totals. Run **Create client timesheet**.

![A finished client timesheet](images/timesheet.png)

## Set a client and a rate

Add properties to a task, to a task or project above it, or to the note that holds the timer. The closest one wins.

```yaml
client: "[[Northwind Bakery]]"
rate: 85
currency: USD
```

If `client` links to a note, the rate and currency can live on that note, so you set them once per client. You can also set a default rate in the settings.

## The tracked time block

````
```tracked-time
period: note-date
group: task
```
````

| Option | Values |
| --- | --- |
| `period` | `note-date` (the date in the note's name), `today`, `yesterday`, `this-week`, `last-week`, `this-month`, `last-month`, `this-year`, `all`, `2027-01-31`, or `2027-01-01..2027-01-31` |
| `group` | `task`, `project`, `rollup` (a project with all its subtasks), `client`, `context`, `day`, `tag`, `source` |
| `client`, `project`, `tag` | Show only this one |
| `show` | `total` for one line, `amounts` to include money, `average` to add the number of entries and the average time |

If hours per project are all you need, there is also [a Base that does it without this plugin](guides/time-report-base/README.md).

## Free and paid

| | Free | Upgrade |
| --- | :---: | :---: |
| Time report, tracked time block, CSV, Markdown table | Yes | Yes |
| Client timesheet as PDF | With a preview mark | Clean |
| Excel file with live formulas and a sheet of every entry | | Yes |
| Mark time as billed, and leave billed time out of the next timesheet | | Yes |

The upgrade is a one-time payment of $15 on [Gumroad](https://sirawit11.gumroad.com/l/client-timesheets). You get an unlock code to paste into the plugin's settings. It covers all your own devices and all updates to version 1.

## How the numbers are worked out

- An entry counts on the day it started, in your device's time zone.
- Timers that are still running are not counted until you stop them.
- dotpm saves a date and a number of hours, so those entries have no start and end time in the CSV and Excel files.
- Rounding applies to each row. Hours are shown to two decimals, and each amount is those hours times the rate, so the timesheet always adds up for your client.
- Entries with a missing or impossible time are listed under the report, so nothing disappears silently.
- One timesheet holds one currency.

This plugin prepares documents. Check them against your local invoice and tax rules before you send them.

## Disclosures

- **Payment:** some features need a paid unlock code, as listed above.
- **Network:** the plugin makes no network requests and collects nothing. The code is checked on your device. The **Get a code** button opens the product page in your browser.
- **Account:** none is needed in the plugin.
- **Files:** exports are saved inside your vault, in the folder you choose.

## Build from source

```
npm install
npm test
npm run build
```

Built with the help of AI and tested in the app with TaskNotes 5, Super Simple Time Tracker, Timekeep 4 and dotpm 2.6.

This plugin is independent. It is not made or endorsed by the authors of the time trackers it reads.

## License

MIT, see [LICENSE](LICENSE). The licenses of the packages it includes are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
