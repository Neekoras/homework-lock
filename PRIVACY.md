# How Homework Lock handles your data

The short version: it reads your schoolwork from Canvas, keeps it in this browser, and doesn't send it to us or anyone else.

The same text is inside the extension: Settings, "Canvas & sync", "How Homework Lock handles your data".

## What it reads from Canvas

Homework Lock asks your school's Canvas site for four things: your name, your classes, your work (titles, due dates, points, and whether it's handed in), and your scores and grades. Work includes the to-dos and events in your Canvas planner. For a class you open in Grades, it also reads the class average on each assignment when Canvas shares it.

It uses the Canvas login this browser already has, so it never sees your password. It doesn't ask for your messages or files, and it keeps none of the work you hand in. It does store the web address of your Canvas profile picture, but never loads or shows it.

## Where it's kept

Everything is kept in this browser, in the storage Chrome gives each extension. That covers what it read from Canvas and what you add yourself: your own tasks, what you've ticked off, time guesses, focus sessions, grade what-ifs, reminders and settings.

If you connected with a Canvas access token instead of your login, the token is kept here too, as plain text. It's only ever sent to your Canvas site.

## What syncs through Chrome

One thing can leave this browser: your settings. If Chrome sync is on, Chrome copies them to your Google account so your other Chrome browsers get them. This is on to start with, and you can turn it off in Settings under "Canvas & sync".

Settings means your list of blocked sites, the names of classes you've hidden, your blocking times, reminder choices and colours. Your name, assignments, scores, grades, tasks and access token are never synced.

Nothing is synced while you're looking at the sample data, and leaving the sample puts your blocked sites, hidden classes and everything else back as they were.

Turning sync off stops new copies. The copy already in your Google account stays until you use "Delete all my data".

## What it never does

- No account to make, and no server of ours. The only site it talks to is your Canvas site.
- No analytics, no tracking, no ads, and no selling or sharing of your data.
- It doesn't change anything in Canvas. It only reads: it can't submit work, send messages or edit anything.
- It doesn't read the pages you visit or keep a history of them. Chrome does the blocking from a list of site names.

## What Chrome lets it do, and why

Chrome asks you about site access one site at a time. Nothing is granted for "all websites" when you install it.

| What Chrome shows or grants | Why |
|---|---|
| "Read and change your data on [your Canvas site]" | Chrome shows this when you connect. It's Chrome's standard wording for any access to a site. Homework Lock uses it only to read the things listed above, and it changes nothing there. |
| "Read and change your data on [a site you block]" | Chrome shows this for each site you add to your blocked list. It's needed to send that site to the "Not yet" page, and to move a tab that's already open on it. Homework Lock doesn't read what's on those sites. |
| Storage | To keep your work, ticks and settings in this browser, and to sync settings if that's on. |
| Alarms | A timer, so it can check Canvas every 15 minutes and end focus sessions and passes on time. |
| Notifications | To show reminders. You can turn them off in Settings. |
| Block content on sites you've allowed (`declarativeNetRequestWithHostAccess`) | This is how Chrome does the blocking. It only works on sites you've said yes to. |
| The tab you're on, when you click the toolbar button (`activeTab`) | So the popup can offer "Block this site" for the site you're looking at. The address isn't kept unless you add the site to your list. |

## How to delete everything

Open Settings, go to "Canvas & sync", and choose "Delete all my data". That removes everything kept in this browser, removes the synced copy of your settings, and asks Chrome to take back the site access it granted.

If you use Homework Lock in more than one Chrome browser, do this in each one. Removing the extension from Chrome also deletes what's kept in that browser. "Disconnect" is smaller. It removes everything that came from Canvas: your name, classes, work, scores and notifications, your ticks and time guesses on Canvas work, and the names of Canvas classes you'd hidden (from the synced copy too, if sync is on). It keeps what you made yourself: your own tasks with their ticks and time guesses, your focus totals (minutes only, no assignment names), and your other settings. Your Grades choices (targets, what-ifs and class levels) are kept too, by class name, in case you reconnect. "Delete all my data" removes those as well.

## Limited Use

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

In plain words: your data is used only to show your work, remind you about it and block the sites you chose. It isn't transferred to anyone, no person reads it, and it's never used for ads or for deciding anything about credit or loans.

## Questions

Contact: add your support email or issues link here

Last updated: 30 November 2026 (2026-11-30)
